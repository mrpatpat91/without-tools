from pathlib import Path


import numpy as np
import onnxruntime as ort


__all__ = [
    "OnnxRunner",
]


def split_into_tiles_with_context(
    img_chw: np.ndarray,
    patch_size_hw: tuple[int, int],
    overlap: int,
):
    """
    Args:
        img_chw: (C, H, W)
        patch_size_hw: (ph, pw) size of each patch.
        overlap: overlap of neighbored patches.

    Returns:
        tiles_chw: list[np.ndarray], each tile in shape of [C, ph, pw]
        orig_hw: (H, W)
        padded_hw: (H_pad, W_pad)
    """
    import math

    assert img_chw.ndim == 3
    C, H, W = img_chw.shape
    ph, pw = patch_size_hw

    assert 2 * overlap < ph and 2 * overlap < pw, "2*overlap must <= patch_size"

    # core region size(remove overlap region)
    core_h = ph - 2 * overlap
    core_w = pw - 2 * overlap
    assert core_h > 0 and core_w > 0

    # compute how much tiles required
    n_tiles_h = math.ceil(H / core_h)
    n_tiles_w = math.ceil(W / core_w)

    # center padded size
    H_pad = n_tiles_h * core_h
    W_pad = n_tiles_w * core_w

    # first padding, make sure padded image divisible by patch size
    pad_h = H_pad - H
    pad_w = W_pad - W
    img_pad = np.pad(
        img_chw,
        pad_width=((0, 0), (0, pad_h), (0, pad_w)),
        mode="reflect",
    )  # (C, H_pad, W_pad)

    # second padding, add reflect context for boundaries
    big_pad = np.pad(
        img_pad,
        pad_width=((0, 0), (overlap, overlap), (overlap, overlap)),
        mode="reflect",
    )  # (C, H_pad+2o, W_pad+2o)

    tiles = []
    for iy in range(n_tiles_h):
        for ix in range(n_tiles_w):
            cy = iy * core_h
            cx = ix * core_w
            y0 = cy
            x0 = cx
            tile = big_pad[:, y0 : y0 + ph, x0 : x0 + pw]
            tiles.append(tile)

    return tiles, (H, W), (H_pad, W_pad)


def merge_tiles_with_context(
    tiles_chw: list[np.ndarray],
    orig_hw: tuple[int, int],
    padded_hw: tuple[int, int],
    overlap: int,
) -> np.ndarray:
    """
    Args:
        tiles_chw:
        orig_hw: original image size.
        padded_hw: center-padded image size.
        overlap: overlap of neighbored patches.

    Returns:
        img_chw: (C, H, W)
    """
    assert len(tiles_chw) > 0
    C, ph, pw = tiles_chw[0].shape
    H, W = orig_hw
    H_pad, W_pad = padded_hw

    assert 2 * overlap < ph and 2 * overlap < pw
    core_h = ph - 2 * overlap
    core_w = pw - 2 * overlap
    n_h = H_pad // core_h
    n_w = W_pad // core_w
    assert n_h * n_w == len(tiles_chw), "tiles != padded_hw"

    img_pad_recon = np.zeros((C, H_pad, W_pad), dtype=tiles_chw[0].dtype)

    idx = 0
    for iy in range(n_h):
        for ix in range(n_w):
            cy = iy * core_h
            cx = ix * core_w

            tile = tiles_chw[idx]
            core = tile[:, overlap : overlap + core_h, overlap : overlap + core_w]
            img_pad_recon[:, cy : cy + core_h, cx : cx + core_w] = core
            idx += 1

    img_recon = img_pad_recon[:, :H, :W]
    return np.ascontiguousarray(img_recon)


def parse_input_shape_fmt(input_shape):
    """parse input shape is nchw or nhwc format.
    We assume c is smaller than h&w dimensions
    """
    assert len(input_shape) == 4

    c1, c2, c3 = input_shape[1:]

    if c1 < min(c2, c3):  # c1 is channel dimension
        return "nchw"
    elif c3 < min(c1, c2):  # c3 is channel dimension
        return "nhwc"
    else:
        raise ValueError(f"can not parse input format for shape: {input_shape}")


def is_channel_last(img: np.ndarray):
    return img.shape[2] < min(img.shape[0], img.shape[1])


def preprocess(img_bgr: np.ndarray):
    """Convert bgr channel last uint8 image to rgb channel first fp32 image."""
    img_rgb = img_bgr[..., ::-1]  # bgr -> rgb
    img_chw = np.transpose(img_rgb, [2, 0, 1])  # hwc -> chw
    img_chw = np.float32(img_chw)  # uint8 -> fp32

    return np.ascontiguousarray(img_chw)


def postprocess(pred_chw: np.ndarray):
    """Convert rgb channel first fp32 image to bgr channel last uint8 image"""

    uint8_chw = pred_chw.clip(0, 255).astype(np.uint8)  # fp32 -> uint8
    img_rgb = np.transpose(uint8_chw, [1, 2, 0])  # chw -> hwc
    img_bgr = img_rgb[..., ::-1]  # rgb to bgr

    return np.ascontiguousarray(img_bgr)


class OnnxRunner:
    """Single Image Super Resolution onnx runner."""

    def __init__(self, onnx_path, sr_scale, tile_overlap: int = 8, debug=False):
        if "CUDAExecutionProvider" in ort.get_available_providers():
            providers = ["CUDAExecutionProvider"]
        else:
            providers = ["CPUExecutionProvider"]

        ort_session = ort.InferenceSession(str(onnx_path), providers=providers)

        input0 = ort_session.get_inputs()[0]
        self.input_name = input0.name
        self.input_shape = tuple(input0.shape)
        self.input_format = parse_input_shape_fmt(input0.shape)
        self.ort_session = ort_session
        self.sr_scale = sr_scale
        self.tile_overlap = max(tile_overlap, 0)
        self.debug = debug

        if self.input_format == "nchw":
            self._in_h, self._in_w = self.input_shape[2:]
        else:  # nhwc
            self._in_h, self._in_w = self.input_shape[1:3]

        if debug:
            self._dbg_out_dir = Path(__file__).parent / "outputs"
            self._dbg_out_dir.mkdir(exist_ok=True, parents=True)

    def _save_dbg_img(self, savename, img):
        if not self.debug:
            return
        import cv2

        cv2.imwrite(str(self._dbg_out_dir / savename), img)

    def run(self, img_bgr: np.ndarray) -> np.ndarray:
        """Do 2x scale-up super resolution on given uint8 bgr image,
        and return scaled uint8 bgr image.
        """
        assert img_bgr.dtype == np.uint8, img_bgr.dtype
        assert img_bgr.ndim in (2, 3), img_bgr.ndim

        if img_bgr.ndim == 3:
            assert is_channel_last(img_bgr), img_bgr.shape

        if self.debug:
            self._save_dbg_img("original_input_bgr.png", img_bgr)

        # =====================
        # preprocessing
        # =====================
        img_chw = preprocess(img_bgr)
        tiles_chw, origin_size_hw, padded_size_hw = split_into_tiles_with_context(
            img_chw, (self._in_h, self._in_w), self.tile_overlap
        )
        if self.debug:
            print(f"tiling to {len(tiles_chw)} tiles")
            tile_bgr = postprocess(tiles_chw[0])
            self._save_dbg_img("tile_bgr.png", tile_bgr)

        # =====================
        # inference
        # =====================
        sr_tiles_chw = []
        for tile_chw in tiles_chw:
            if self.input_format == "nhwc":
                input_3d = np.transpose(tile_chw, [1, 2, 0])  # chw -> hwc
            else:
                input_3d = tile_chw

            outputs = self.ort_session.run(None, {self.input_name: input_3d[None, ...]})
            sr_tile = outputs[0][0]  # chw or hwc format

            if self.input_format == "nhwc":
                sr_tile_chw = np.transpose(sr_tile, [2, 0, 1])  # hwc -> chw
            else:
                sr_tile_chw = sr_tile

            sr_tiles_chw.append(sr_tile_chw)

        if self.debug:
            sr_padded_tile_bgr = postprocess(sr_tiles_chw[0])
            self._save_dbg_img("sr_padded_tile_bgr.png", sr_padded_tile_bgr)

        # =====================
        # postprocessing
        # =====================
        sr_origin_hw = (
            int(origin_size_hw[0] * self.sr_scale),
            int(origin_size_hw[1] * self.sr_scale),
        )
        sr_padded_hw = (
            int(padded_size_hw[0] * self.sr_scale),
            int(padded_size_hw[1] * self.sr_scale),
        )
        sr_overlap = int(self.tile_overlap * self.sr_scale)

        sr_padded_chw = merge_tiles_with_context(
            sr_tiles_chw,
            orig_hw=sr_origin_hw,
            padded_hw=sr_padded_hw,
            overlap=sr_overlap,
        )
        if self.debug:
            sr_padded_img_bgr = postprocess(sr_padded_chw)
            self._save_dbg_img("sr_padded_img_bgr.png", sr_padded_img_bgr)

        sr_chw = sr_padded_chw[..., : sr_origin_hw[0], : sr_origin_hw[1]]

        sr_img_bgr = postprocess(sr_chw)

        return sr_img_bgr

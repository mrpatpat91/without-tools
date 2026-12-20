#!/usr/bin/env python3
"""Export the pinned Real-ESRGAN compact x4 model to a browser-friendly ONNX file.

Maintenance-only helper. It is not run by the normal project build. Install PyTorch
and ONNX in an isolated environment before invoking it.
"""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F


EXPECTED_WEIGHTS_SHA256 = "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"
MODEL_INPUT_SIZE = 208


class PortablePReLU(nn.Module):
    """PReLU expressed with portable ONNX operators."""

    def __init__(self, channels: int) -> None:
        super().__init__()
        self.weight = nn.Parameter(torch.empty(channels))

    def forward(self, value: torch.Tensor) -> torch.Tensor:
        positive = F.relu(value)
        slope = self.weight.view(1, -1, 1, 1)
        return positive + slope * (value - positive)


class SRVGGNetCompact(nn.Module):
    """Architecture used by the official realesr-general-x4v3 checkpoint."""

    def __init__(self) -> None:
        super().__init__()
        body: list[nn.Module] = [nn.Conv2d(3, 64, 3, 1, 1), PortablePReLU(64)]
        for _ in range(32):
            body.extend((nn.Conv2d(64, 64, 3, 1, 1), PortablePReLU(64)))
        body.append(nn.Conv2d(64, 3 * 4 * 4, 3, 1, 1))
        self.body = nn.ModuleList(body)
        self.upsampler = nn.PixelShuffle(4)

    def forward(self, value: torch.Tensor) -> torch.Tensor:
        result = value
        for layer in self.body:
            result = layer(result)
        return self.upsampler(result) + F.interpolate(value, scale_factor=4, mode="nearest")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("weights", type=Path)
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()

    digest = sha256(arguments.weights)
    if digest != EXPECTED_WEIGHTS_SHA256:
        raise SystemExit(f"Unexpected checkpoint SHA-256: {digest}")

    checkpoint = torch.load(arguments.weights, map_location="cpu", weights_only=True)
    parameters = checkpoint.get("params_ema", checkpoint.get("params", checkpoint))
    model = SRVGGNetCompact()
    model.train(False)
    model.load_state_dict(parameters, strict=True)
    arguments.output.parent.mkdir(parents=True, exist_ok=True)

    with torch.inference_mode():
        torch.onnx.export(
            model,
            torch.zeros(1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE),
            arguments.output,
            input_names=["input"],
            output_names=["output"],
            dynamo=False,
            opset_version=17,
            do_constant_folding=True,
        )

    print(f"Wrote {arguments.output} ({arguments.output.stat().st_size} bytes, SHA-256 {sha256(arguments.output)})")


if __name__ == "__main__":
    main()

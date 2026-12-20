# PDF signing font QA

On 12 August 2026 the first rotated-CropBox export used PDF Standard-14
Helvetica. Poppler rendered its otherwise extractable date and location as
crossed placeholder boxes, so that result was rejected before release.

The rejected diagnostic files were removed after review; their evidence hashes
remain here:

- `pdf-sign-date-location-standard14-boxes.pdf`: SHA-256
  `dfc81a18e6f25d1aef7ae6aa860d71d81e6d7ba3345055855f3159294d2f8fe9`
- `page3-standard14-boxes-300dpi.png`: SHA-256
  `5585cf1b1dee45d45e9534fdc53338d800cc6ed9b714ff61ec66aa6afcfedf20`

The productive implementation instead embeds a subset of the pinned local
Apache-2.0 Roboto Regular font. The final production manifest was built at
12:16:31 CEST with SHA-256
`73b1e4dcda70ab9a470e8ff593b0cd4c47f2dbe39a567395fe764285136e00e3`.
After that build, the production browser smoke exported a fractional offset
CropBox (`x=100.25`, `y=150.5`, `width=400.5`, `height=500.25`) at every
supported rotation. It verified the exact inline `FontFace`, preview metrics,
text extraction, signature geometry and rendered text pixels. Poppler 26.04.0
then rendered each selected page at 300 dpi; all four PNGs were visually
inspected for upright, readable, unclipped date, location and signature.

| Rotation | Export PDF SHA-256 | Poppler PNG SHA-256 |
| ---: | --- | --- |
| 0° | `22627cd38e0e604e9101c2dd7598cf275d2d2caa58381cc89f729dcbb82f7d7d` | `ccedf637ee3196554d153db85371a8c5b2d462e66e32b0ee116de6ba6417ed86` |
| 90° | `3469fb980b83defd963b520b9e8e2ca151403b9638ef95155b20fbae817c9fa8` | `5edb210bfe13307682f103840be8b778d02e4041d2a9850d2574a95ca8cbf776` |
| 180° | `c0a52bb1590f53bb6c1920ced01955c086c57aa90bb898e53534e8abba18f33a` | `9f857ba3a53665a40ccf7fc53d3f63af46bcc55d85c2a69486b4e6dbaad02645` |
| 270° | `5694013f809a9ab637865eea9c5e5d37d2f3f10040358cfe8005b9d35b16fabf` | `931758ca22f489218ad2e4ec39b5036965ae2633c53950bb04d988b79e1e2df5` |

The temporary diagnostic and acceptance PDFs/PNGs are not copied to `dist`
and were removed after their hashes and findings were recorded here.

"""Builds public/brand/mascot-cheer.webp, the weight-PR celebration, from an 8x8 sprite sheet.

    python3 scripts/build-cheer-sprite.py path/to/sheet.png

The sheet this was written for has faint grid lines and frame numbers drawn on it, and its
last two rows came out squashed (shorter cells, same width). So this:
- finds the grid from the faint line pixels and keeps only each cell's inside,
- clears the frame number in each cell's top-left corner and the near-invisible background noise,
- un-squashes any row whose purple bands (headband to waistband) are shorter than the
  reference row's, by stretching it vertically to match,
- gives the squashed rows' frames, which also lost the bottom of the torch, the torch base of the
  last full-height frame before them (the same pose), so every frame shows the whole mascot,
- writes the frames left to right as one strip. It prints the frame size; keep the CSS in
  public/style.css (.cheer-sprite) in step with it.

Frames keep their position in the cell, because the slide-in from the right is drawn into the art.

Needs: pip install pillow numpy
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

GRID = 8
LABEL_BOX = (26, 44)  # height, width of the frame-number corner to clear
OUT = Path(__file__).resolve().parent.parent / "public" / "brand" / "mascot-cheer.webp"


def line_spans(profile):
    """Gaps between grid lines, as (start, end) of each cell's inside."""
    on = profile > 0.35
    cells, start = [], None
    for i, v in enumerate(on):
        if not v and start is None:
            start = i
        elif v and start is not None:
            if i - start > 40:
                cells.append((start, i - 1))
            start = None
    if start is not None and len(on) - start > 40:
        cells.append((start, len(on) - 1))
    return cells


def purple_span(cell):
    """Top and bottom of the purple headband/waistband, the most stable feature across frames."""
    r, g, b, a = (cell[..., i].astype(int) for i in range(4))
    ys = np.nonzero((a > 200) & (r > 90) & (b > 110) & (g < 90))[0]
    return (np.percentile(ys, 2), np.percentile(ys, 98)) if len(ys) > 50 else None


def main(src):
    rgba = np.array(Image.open(src).convert("RGBA"))
    alpha = rgba[..., 3].astype(int)
    faint = (alpha >= 15) & (alpha <= 120)
    cols = line_spans(faint.mean(0))
    rows = line_spans(faint.mean(1))
    if len(cols) != GRID or len(rows) != GRID:
        sys.exit(f"Expected an {GRID}x{GRID} grid, found {len(cols)} columns and {len(rows)} rows.")
    width = min(x1 - x0 + 1 for x0, x1 in cols)

    cells = []
    for y0, y1 in rows:
        row = []
        for x0, x1 in cols:
            cell = rgba[y0 : y1 + 1, x0 : x0 + width].copy()
            # The frame number is light gray text; the mascot is all saturated orange and purple.
            corner = cell[: LABEL_BOX[0], : LABEL_BOX[1]]
            rgb = corner[..., :3].astype(int)
            gray = (rgb.max(-1) - rgb.min(-1) < 45) | (corner[..., 3] < 150)
            corner[gray] = 0
            cell[cell[..., 3] < 20] = 0
            row.append(cell)
        cells.append(row)

    # Each row's median purple span. A row whose cells are clearly shorter than the rest was
    # squashed; it's stretched so its span matches the last full-height row before it (which
    # shows the same pose at that point in the animation). Other rows are left as drawn.
    spans = []
    for row in cells:
        found = [s for s in (purple_span(c) for c in row) if s]
        spans.append((np.median([s[0] for s in found]), np.median([s[1] for s in found])) if found else None)
    full = np.median([y1 - y0 + 1 for y0, y1 in rows])
    ref = None
    fits = []
    for (y0, y1), span in zip(rows, spans):
        if y1 - y0 + 1 >= 0.9 * full or not span or not ref:
            fits.append((1.0, 0))
            if span and y1 - y0 + 1 >= 0.9 * full:
                ref = span
            continue
        scale = (ref[1] - ref[0]) / (span[1] - span[0])
        fits.append((scale, round(ref[0] - span[0] * scale)))

    frames = []
    for row, (scale, shift) in zip(cells, fits):
        for cell in row:
            if scale != 1.0:
                h = round(cell.shape[0] * scale)
                cell = np.array(Image.fromarray(cell).resize((width, h), Image.LANCZOS))
            frames.append((cell, shift, scale != 1.0))

    height = min(y1 - y0 + 1 for (y0, y1) in rows if y1 - y0 + 1 >= 0.9 * full)
    strip = np.zeros((height, width * len(frames), 4), dtype=np.uint8)
    for i, (cell, dy, _) in enumerate(frames):
        src_y0 = max(0, -dy)
        dst_y0 = max(0, dy)
        h = min(height - dst_y0, cell.shape[0] - src_y0)
        strip[dst_y0 : dst_y0 + h, i * width : (i + 1) * width] = cell[src_y0 : src_y0 + h]

    # A squashed row's cells also lost the bottom of the torch. Those frames hold the same pose as
    # the last full-height frame before them, so give them that frame's torch base, from just
    # under the waistband down.
    join = int(ref[1]) + 8  # on the plain cone, below the fist and waistband
    donor = None
    for i, (_, _, squashed) in enumerate(frames):
        if not squashed:
            donor = i
        elif donor is not None:
            strip[join:, i * width : (i + 1) * width] = strip[join:, donor * width : (donor + 1) * width]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(strip).save(OUT, "WEBP", quality=88, method=6)
    info = {"frames": len(frames), "frameWidth": width, "frameHeight": height,
            "rowScale": [round(s, 3) for s, _ in fits]}
    print(json.dumps(info), f"{OUT.stat().st_size // 1024} KB -> {OUT}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])

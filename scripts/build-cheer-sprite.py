"""Builds public/brand/mascot-cheer.webp, the weight-PR celebration, from an 8x8 sprite sheet.

    python3 scripts/build-cheer-sprite.py path/to/sheet.png

The sheets this was written for have grid lines and frame numbers drawn on them, and their
last two rows came out squashed (shorter cells, same width). So this:
- finds the grid from the line pixels (faint, or solid gray) and keeps only each cell's inside.
  A line it can't see (the mascot covers it) is filled in by splitting the oversized cell,
- clears the frame number in each cell's top-left corner and the near-invisible background noise,
- for any row with clearly shorter cells, works out whether it was squashed or just cropped by
  trying vertical stretches and offsets and keeping the one that best matches the full-height
  frames (the poses repeat through the animation),
- gives the squashed rows' frames, which also lost the bottom of the torch, the torch base of
  the full-height frame that matches them best just above the join,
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
LABEL_BOX = (34, 50)  # height, width of the frame-number corner to clear
OUT = Path(__file__).resolve().parent.parent / "public" / "brand" / "mascot-cheer.webp"


def line_spans(profile):
    """Gaps between grid lines, as (start, end) of each cell's inside. A gap far bigger than the
    others hides a line the mascot covers, so it's split evenly."""
    on = profile > 0.3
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
    typical = np.median([b - a + 1 for a, b in cells])
    out = []
    for a, b in cells:
        n = max(1, round((b - a + 1) / typical))
        step = (b - a + 1) / n
        out += [(round(a + k * step) + (2 if k else 0), round(a + (k + 1) * step) - 1) for k in range(n)]
    return out


def premultiplied(cell, step=2):
    """Colour times opacity, downsampled, for comparing frames."""
    c = cell[::step, ::step].astype(np.float32)
    return c[..., :3] * (c[..., 3:] / 255.0)


def fit_short_row(row, donors):
    """(scale, shift) that best maps a short row's cells onto full-height frames."""
    width = row[0].shape[1]
    targets = [premultiplied(d) for d in donors]
    best = (np.inf, 1.0, 0)
    for scale in np.arange(0.8, 1.42, 0.02):
        scaled = [np.array(Image.fromarray(c).resize((width, round(c.shape[0] * scale)), Image.LANCZOS)) for c in row[::2]]
        for shift in range(-8, 9, 2):
            cost = 0.0
            for cell in scaled:
                src = premultiplied(cell)
                dy = shift // 2
                h = min(src.shape[0] - max(0, -dy), targets[0].shape[0] - max(0, dy)) - 4
                a = src[max(0, -dy) : max(0, -dy) + h]
                cost += min(np.abs(t[max(0, dy) : max(0, dy) + h] - a).mean() for t in targets)
            if cost < best[0]:
                best = (cost, float(scale), shift)
    return best[1], best[2]


def purple_span(cell):
    """Top and bottom of the purple headband/waistband, the most stable feature across frames."""
    r, g, b, a = (cell[..., i].astype(int) for i in range(4))
    ys = np.nonzero((a > 200) & (r > 90) & (b > 110) & (g < 90))[0]
    return (np.percentile(ys, 2), np.percentile(ys, 98)) if len(ys) > 50 else None


def main(src):
    rgba = np.array(Image.open(src).convert("RGBA"))
    alpha = rgba[..., 3].astype(int)
    rgb = rgba[..., :3].astype(int)
    solid_gray = (alpha > 120) & (rgb.max(-1) - rgb.min(-1) < 55) & (rgb.max(-1) > 70) & (rgb.max(-1) < 200)
    lines = ((alpha >= 15) & (alpha <= 120)) | solid_gray
    cols = line_spans(lines.mean(0))
    rows = line_spans(lines.mean(1))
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

    # Squashed or cropped? Fit each short row against the full-height frames after the slide-in.
    full = np.median([y1 - y0 + 1 for y0, y1 in rows])
    is_full = [y1 - y0 + 1 >= 0.9 * full for y0, y1 in rows]
    height = min(y1 - y0 + 1 for (y0, y1), ok in zip(rows, is_full) if ok)
    donors = [c[:height] for r, row in enumerate(cells) if is_full[r] and r > 0 for c in row[::2]]
    fits = []
    for row, ok in zip(cells, is_full):
        if ok:
            fits.append((1.0, 0))
        else:
            scale, shift = fit_short_row(row, donors)
            fits.append((1.0, shift) if abs(scale - 1) < 0.05 else (scale, shift))
    # Waistband of the full-height frames, for where to join a borrowed torch base.
    spans = [s for r, row in enumerate(cells) if is_full[r] for s in (purple_span(c) for c in row) if s]
    ref = (np.median([s[0] for s in spans]), np.median([s[1] for s in spans]))

    # Each frame: (pixels, vertical shift, where its own art ends, or None for full-height frames).
    frames = []
    for (y0, y1), row, (scale, shift) in zip(rows, cells, fits):
        short = y1 - y0 + 1 < 0.9 * full
        for cell in row:
            if scale != 1.0:
                cell = np.array(Image.fromarray(cell).resize((width, round(cell.shape[0] * scale)), Image.LANCZOS))
            frames.append((cell, shift, shift + cell.shape[0] if short else None))

    strip = np.zeros((height, width * len(frames), 4), dtype=np.uint8)
    for i, (cell, dy, _) in enumerate(frames):
        src_y0 = max(0, -dy)
        dst_y0 = max(0, dy)
        h = min(height - dst_y0, cell.shape[0] - src_y0)
        strip[dst_y0 : dst_y0 + h, i * width : (i + 1) * width] = cell[src_y0 : src_y0 + h]

    # Short rows lost the bottom of the mascot. Each such frame gets the lower part of the
    # full-height frame (after the slide-in) that matches it best just above the join. The join is
    # on the plain cone below the waistband, or just above where the frame's own art ends.
    frame = lambda i: strip[:, i * width : (i + 1) * width].astype(int)
    donors = [i for i, (_, _, end) in enumerate(frames) if end is None and i >= GRID]
    for i, (_, _, end) in enumerate(frames):
        if end is None:
            continue
        join = min(int(ref[1]) + 8, end - 3)
        band = slice(join - 12, join)
        donor = min(donors, key=lambda d: np.abs(frame(d)[band] - frame(i)[band]).mean())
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

"""Builds public/brand/mascot-cheer.webp, the weight-PR celebration, from a 4x4 sprite sheet.

    python3 scripts/build-cheer-sprite.py path/to/sheet.png

What it does:
- Clears the near-invisible background noise (alpha below 12) left by background removal.
- Finds each frame's shapes as connected pieces of the whole sheet, so a flame that pokes
  past its grid cell isn't cut off, and gives each piece to the cell its center is in.
- Lines the frames up on the body's horizontal center, keeping each frame's vertical
  position, because the jump is drawn into the art.
- Writes the 16 frames left to right as one strip (frames are FRAME_W x FRAME_H) plus a
  JSON note of the size, which public/app.js reads as constants.

Needs: pip install pillow numpy scipy
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

GRID = 4
OUT = Path(__file__).resolve().parent.parent / "public" / "brand" / "mascot-cheer.webp"


def main(src):
    rgba = np.array(Image.open(src).convert("RGBA"))
    alpha = rgba[..., 3]
    alpha[alpha < 12] = 0
    alpha[alpha >= 245] = 255
    rgba[alpha == 0] = 0

    size = rgba.shape[0]
    edges = [round(i * size / GRID) for i in range(GRID + 1)]
    labels, count = ndimage.label(alpha > 0, structure=np.ones((3, 3)))
    centers = ndimage.center_of_mass(alpha > 0, labels, range(1, count + 1))
    sizes = ndimage.sum(alpha > 0, labels, range(1, count + 1))

    def cell_of(y, x):
        row = min(int(y * GRID / size), GRID - 1)
        col = min(int(x * GRID / size), GRID - 1)
        return row * GRID + col

    frames = []
    for f in range(GRID * GRID):
        r, c = divmod(f, GRID)
        oy, ox = edges[r], edges[c]
        ids = [i + 1 for i, (cy, cx) in enumerate(centers) if cell_of(cy, cx) == f and sizes[i] >= 6]
        mask = np.isin(labels, ids)
        body = max(ids, key=lambda i: sizes[i - 1])
        by, bx = np.nonzero(labels == body)
        ys, xs = np.nonzero(mask)
        frames.append({"mask": mask, "origin": (oy, ox), "body_cx": bx.mean() - ox, "box": (ys.min(), ys.max(), xs.min(), xs.max())})

    target_cx = float(np.median([fr["body_cx"] for fr in frames]))
    for fr in frames:
        fr["dx"] = round(target_cx - fr["body_cx"])

    # One frame size that fits every frame after alignment, plus a little padding.
    pad = 6
    top = min(fr["box"][0] - fr["origin"][0] for fr in frames) - pad
    bottom = max(fr["box"][1] - fr["origin"][0] for fr in frames) + pad
    left = min(fr["box"][2] - fr["origin"][1] + fr["dx"] for fr in frames) - pad
    right = max(fr["box"][3] - fr["origin"][1] + fr["dx"] for fr in frames) + pad
    fw, fh = right - left + 1, bottom - top + 1

    strip = np.zeros((fh, fw * len(frames), 4), dtype=np.uint8)
    for i, fr in enumerate(frames):
        ys, xs = np.nonzero(fr["mask"])
        ty = ys - fr["origin"][0] - top
        tx = xs - fr["origin"][1] + fr["dx"] - left + i * fw
        strip[ty, tx] = rgba[ys, xs]

    OUT.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(strip).save(OUT, "WEBP", quality=86, method=6)
    info = {"frames": len(frames), "frameWidth": int(fw), "frameHeight": int(fh)}
    print(json.dumps(info), f"{OUT.stat().st_size // 1024} KB -> {OUT}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])

"""Builds Blaze's "workout done" animation (public/squad/finish-blaze.webp) from an 8x8 sheet.

    python3 scripts/build-blaze-finish.py path/to/sheet.png

The sheet is 64 frames, 8 across and 8 down in equal cells, read left to right, top to bottom:
Blaze flexes, powers up in purple flames, and settles. This:
- cuts each cell a few pixels in, so the grid lines don't come along,
- clears the frame number in each cell's top-left corner,
- drops the dark, blocky haze behind the flames (dark, see-through pixels fade out; the solid
  outline and the bright flames stay),
- lines every frame up on Blaze's feet, so he stays put while the flames move,
- writes the 64 frames left to right in one strip. It prints the frame size for the CSS.

Needs: pip install pillow numpy scipy
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

COLS = ROWS = 8
INSET = 3
NUMBER_BOX = (34, 22)  # the "01" label in each cell's corner
OUT = Path(__file__).resolve().parent.parent / "public" / "squad" / "finish-blaze.webp"

sheet = np.array(Image.open(sys.argv[1]).convert("RGBA")).astype(np.float32)
H, W = sheet.shape[:2]
cw, ch = W / COLS, H / ROWS

frames = []
for r in range(ROWS):
    for c in range(COLS):
        x0, y0 = int(round(c * cw)) + INSET, int(round(r * ch)) + INSET
        x1, y1 = int(round((c + 1) * cw)) - INSET, int(round((r + 1) * ch)) - INSET
        f = sheet[y0:y1, x0:x1].copy()
        f[: NUMBER_BOX[1], : NUMBER_BOX[0], 3] = 0
        rgb, a = f[..., :3], f[..., 3]
        lum = rgb @ np.array([0.299, 0.587, 0.114])
        # Haze: see-through and dark. Fade it by how dark it is; leave solid pixels alone.
        haze = a < 235
        keep = np.clip((lum - 45) / 70, 0, 1)
        a[haze] = a[haze] * keep[haze]
        a[a < 10] = 0
        f[..., 3] = a
        frames.append(f)

fh = min(f.shape[0] for f in frames)
fw = min(f.shape[1] for f in frames)
frames = [f[:fh, :fw] for f in frames]


def feet(f):
    """The middle of the bottom of the biggest solid shape: where Blaze stands."""
    solid = f[..., 3] > 200
    labels, n = ndimage.label(solid)
    if not n:
        return fw / 2, fh
    body = labels == (np.argmax(ndimage.sum(solid, labels, range(1, n + 1))) + 1)
    ys, xs = np.nonzero(body)
    bottom = ys.max()
    low = xs[ys >= bottom - 8]
    return (low.min() + low.max()) / 2, bottom


spots = [feet(f) for f in frames]
tx = np.median([s[0] for s in spots])
ty = np.median([s[1] for s in spots])
out = Image.new("RGBA", (fw * len(frames), fh), (0, 0, 0, 0))
for i, (f, (fx, fy)) in enumerate(zip(frames, spots)):
    dx = int(round(tx - fx))
    dy = int(round(ty - fy)) if abs(ty - fy) <= 6 else 0
    img = Image.fromarray(np.clip(f, 0, 255).astype(np.uint8), "RGBA")
    cell = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
    cell.paste(img, (dx, dy), img)  # shifted inside its own cell, so it can't spill into a neighbor
    out.paste(cell, (i * fw, 0))
out.save(OUT, "WEBP", quality=78, alpha_quality=80, method=6)
print(f"{len(frames)} frames of {fw} x {fh} -> {OUT} ({OUT.stat().st_size // 1024} KB)")

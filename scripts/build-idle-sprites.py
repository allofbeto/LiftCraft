"""Builds the Torch Squad's idle animations in public/squad/ from 6x4 sprite sheets.

    python3 scripts/build-idle-sprites.py torch=path/to/torch.png sizzle=path/to/sizzle.png ...

Each sheet is 24 frames on a transparent background, laid out 6 across and 4 down in equal
cells, read left to right, top to bottom. For each character this:
- cuts the frames,
- crops every frame to the same box (the union of what's drawn in all of them, plus a little
  room), so the breathing and swaying stay exactly as drawn,
- writes public/squad/idle-<name>.webp: the 24 frames left to right in one strip, and
  idle-<name>-sm.webp at half size, for small spots like the Home tiles (about half the bytes).
It prints each strip's frame size; the CSS (.idle-sprite in public/style.css) plays them.

Needs: pip install pillow numpy
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image

COLS, ROWS = 6, 4
PAD = 6
OUT = Path(__file__).resolve().parent.parent / "public" / "squad"


def build(name, src):
    sheet = Image.open(src).convert("RGBA")
    cw, ch = sheet.width // COLS, sheet.height // ROWS
    frames = [sheet.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch)) for r in range(ROWS) for c in range(COLS)]
    boxes = []
    for f in frames:
        a = np.array(f)[..., 3]
        a[a < 12] = 0  # faint noise
        ys, xs = np.nonzero(a)
        boxes.append((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    x0 = max(min(b[0] for b in boxes) - PAD, 0)
    y0 = max(min(b[1] for b in boxes) - PAD, 0)
    x1 = min(max(b[2] for b in boxes) + PAD, cw)
    y1 = min(max(b[3] for b in boxes) + PAD, ch)
    w, h = x1 - x0, y1 - y0
    strip = Image.new("RGBA", (w * len(frames), h), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        cell = np.array(f)
        cell[cell[..., 3] < 12] = 0
        strip.paste(Image.fromarray(cell).crop((x0, y0, x1, y1)), (i * w, 0))
    out = OUT / f"idle-{name}.webp"
    strip.save(out, "WEBP", quality=90, method=6)
    small = strip.resize((strip.width // 2, strip.height // 2), Image.LANCZOS)
    small.save(OUT / f"idle-{name}-sm.webp", "WEBP", quality=88, method=6)
    centers = [((b[0] + b[2]) / 2, b[3]) for b in boxes]
    drift = max(c[0] for c in centers) - min(c[0] for c in centers)
    sm = (OUT / f"idle-{name}-sm.webp").stat().st_size // 1024
    print(f"{name}: {len(frames)} frames of {w}x{h}, {out.stat().st_size // 1024} KB (small {sm} KB), sideways drift {drift:.0f}px")


if __name__ == "__main__":
    pairs = [a.split("=", 1) for a in sys.argv[1:]]
    if not pairs or any(len(p) != 2 for p in pairs):
        sys.exit(__doc__)
    OUT.mkdir(parents=True, exist_ok=True)
    for name, src in pairs:
        build(name, src)

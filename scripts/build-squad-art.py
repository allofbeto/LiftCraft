"""Builds the Torch Squad character art in public/squad/ from a folder of transparent PNGs.

    python3 scripts/build-squad-art.py "path/to/TorchRep Squad Art"

Each file is named character-emotion.png (e.g. torch-excited.png). The renders come framed
differently (one fills its canvas, another uses 70% of it), so each one is trimmed to the
character and placed on the same square canvas at the same height, centered, with the feet
on the same line. That way a reaction never jumps in size from one moment to the next.

Writes public/squad/character-emotion.webp at 512 x 512 (sharp at the sizes the app shows,
on 3x phone screens).

Needs: pip install pillow numpy
"""

import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 512
HEIGHT = 0.88  # character height as a share of the canvas
MAX_WIDTH = 0.96
BOTTOM = 0.04  # space under the feet
OUT = Path(__file__).resolve().parent.parent / "public" / "squad"
NAME = re.compile(r"^[a-z]+-[a-z]+\.png$")


def normalize(path):
    im = Image.open(path).convert("RGBA")
    alpha = np.array(im)[..., 3]
    ys, xs = np.nonzero(alpha > 8)
    if not len(ys):
        sys.exit(f"{path.name} has no visible pixels. Is the background transparent?")
    if (alpha[0, :] > 200).mean() > 0.5 or (alpha[:, 0] > 200).mean() > 0.5:
        sys.exit(f"{path.name} doesn't look transparent: its edges are solid.")
    art = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    scale = min(SIZE * HEIGHT / art.height, SIZE * MAX_WIDTH / art.width)
    art = art.resize((round(art.width * scale), round(art.height * scale)), Image.LANCZOS)
    canvas = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    canvas.alpha_composite(art, ((SIZE - art.width) // 2, SIZE - round(SIZE * BOTTOM) - art.height))
    return canvas


def main(src):
    files = sorted(p for p in Path(src).iterdir() if NAME.match(p.name))
    if not files:
        sys.exit(f"No character-emotion.png files in {src}")
    OUT.mkdir(parents=True, exist_ok=True)
    for path in files:
        out = OUT / f"{path.stem}.webp"
        normalize(path).save(out, "WEBP", quality=90, method=6)
        print(f"{out.stat().st_size // 1024:4d} KB  {out.relative_to(OUT.parent.parent)}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])

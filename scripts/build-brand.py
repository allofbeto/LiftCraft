"""Builds TorchRep's logo and app icons in public/brand/ from the two source images.

    python3 scripts/build-brand.py path/to/logo.png path/to/icon.png

logo.png: the full logo (flexing Torch + "torchrep"), transparent background.
  - Clears the faint specks left around it by background removal, and trims to the artwork.
  - logo-on-light.webp keeps the dark "torch" lettering, for light screens.
  - logo-on-dark.webp turns that lettering near-white, for dark screens.
icon.png: the square app icon (Torch's face), rounded corners transparent.
  - favicon.png (64), icon-192.png and icon-512.png keep the transparent corners.
  - apple-touch-icon.png (180) fills the corners with the icon's own orange, because iOS
    draws transparent corners as black and rounds the icon itself.

Needs: pip install pillow numpy scipy
"""

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

OUT = Path(__file__).resolve().parent.parent / "public" / "brand"
LIGHT_TEXT = (244, 238, 248)


def clean(rgba, min_alpha=40, min_piece=60):
    """Drop faint pixels and stray specks; keep every real piece of the artwork."""
    a = rgba[..., 3]
    a[a < min_alpha] = 0
    labels, n = ndimage.label(a > 0, structure=np.ones((3, 3)))
    sizes = ndimage.sum(a > 0, labels, range(1, n + 1))
    small = np.isin(labels, [i + 1 for i, s in enumerate(sizes) if s < min_piece])
    rgba[small] = 0
    ys, xs = np.nonzero(rgba[..., 3])
    return rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]


def logo(src):
    rgba = clean(np.array(Image.open(src).convert("RGBA")))
    on_light = Image.fromarray(rgba)
    # The "torch" lettering is the only near-black, colourless part of the logo.
    dark = rgba.copy()
    rgb = dark[..., :3].astype(int)
    lettering = (dark[..., 3] > 0) & (rgb.max(-1) < 110) & (rgb.max(-1) - rgb.min(-1) < 45)
    dark[lettering, :3] = LIGHT_TEXT
    on_dark = Image.fromarray(dark)
    width = 960
    for im, name in ((on_light, "logo-on-light.webp"), (on_dark, "logo-on-dark.webp")):
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        im.save(OUT / name, "WEBP", quality=92, method=6)
        print(f"{name}: {im.size}")


def icons(src):
    icon = Image.open(src).convert("RGBA")
    for size, name in ((64, "favicon.png"), (192, "icon-192.png"), (512, "icon-512.png")):
        icon.resize((size, size), Image.LANCZOS).save(OUT / name, optimize=True)
        print(f"{name}: {size}x{size}")
    a = np.array(icon)
    inner = a[a[..., 3] == 255][..., :3]
    edge = tuple(int(v) for v in np.median(a[a.shape[0] // 2, 4:24, :3], axis=0)) if a[a.shape[0] // 2, 10, 3] == 255 else tuple(int(v) for v in np.median(inner, axis=0))
    flat = Image.new("RGBA", icon.size, edge + (255,))
    flat.alpha_composite(icon)
    flat.convert("RGB").resize((180, 180), Image.LANCZOS).save(OUT / "apple-touch-icon.png", optimize=True)
    print(f"apple-touch-icon.png: 180x180, corners filled with {edge}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    OUT.mkdir(parents=True, exist_ok=True)
    logo(sys.argv[1])
    icons(sys.argv[2])

"""Builds the memory game's card faces (public/memory/*.webp) from the squad tile sheets.

    python3 scripts/build-memory-cards.py sheet-a.png sheet-b.png

Each sheet is 4 tiles across and 5 down on black, one squad member per row: Torch, Blaze,
Spark, Sizzle, Ember. Each tile is found by its edges (the black gutters between them), trimmed,
given transparent rounded corners, and saved at 240 px wide as <who>-<sheet><n>.webp.

Needs: pip install pillow numpy
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROWS = ["torch", "blaze", "spark", "sizzle", "ember"]
OUT = Path(__file__).resolve().parent.parent / "public" / "memory"
W = 240


def spans(dark_share, n):
    """The n longest stretches that aren't gutter."""
    runs, start = [], None
    for i, gutter in enumerate(dark_share > 0.6):
        if not gutter and start is None:
            start = i
        if gutter and start is not None:
            runs.append((start, i))
            start = None
    if start is not None:
        runs.append((start, len(dark_share)))
    return sorted(sorted(runs, key=lambda r: r[1] - r[0], reverse=True)[:n])


for sheet_i, path in enumerate(sys.argv[1:3]):
    im = Image.open(path).convert("RGB")
    a = np.array(im).astype(int)
    dark = a.sum(2) < 60
    cols, rows = spans(dark.mean(0), 4), spans(dark.mean(1), 5)
    for r, (y0, y1) in enumerate(rows):
        for c, (x0, x1) in enumerate(cols):
            tile = im.crop((x0 + 2, y0 + 2, x1 - 2, y1 - 2)).convert("RGBA")
            h = round(tile.height * W / tile.width)
            tile = tile.resize((W, h), Image.LANCZOS)
            mask = Image.new("L", (W, h), 0)
            ImageDraw.Draw(mask).rounded_rectangle((0, 0, W - 1, h - 1), radius=18, fill=255)
            tile.putalpha(mask)
            name = f"{ROWS[r]}-{'ab'[sheet_i]}{c + 1}.webp"
            tile.save(OUT / name, "WEBP", quality=80, method=6)
print(len(list(OUT.glob("*.webp"))), "cards in", OUT)

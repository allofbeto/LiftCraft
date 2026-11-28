"""Builds the cardio icons in public/cardio/ from the icon sheet (2 rows of 6 tiles on white).

    python3 scripts/build-cardio-icons.py path/to/sheet.png public/cardio

Each tile's card face is cropped, its off-white card is made transparent (a flood fill from the
edges, so the character and any scenery stay), corners are rounded for scenes that reach the
edge, and it's written at 192 x 192 as PNG; then convert with cwebp (see the end of this file).
A preview of all twelve on light and dark lands in the output folder as _preview.png.

Needs: pip install pillow numpy
"""
import sys
from collections import deque
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
src = Image.open(sys.argv[1]).convert('RGB'); out_dir = sys.argv[2]
rows = [95, 443]; cols = [(13, 298), (309, 593), (603, 882), (892, 1175), (1186, 1470), (1480, 1762)]
names = [["run", "walk", "bike", "row", "swim", "yoga"], ["climb", "skate", "box", "dance", "hike", "flame"]]
sheet = Image.new('RGBA', (6 * 200, 4 * 200), (255, 255, 255, 255))
sheet.paste((40, 40, 40, 255), (0, 400, 1200, 800))
for r, y0 in enumerate(rows):
    for c, (x0, x1) in enumerate(cols):
        inset = 21
        size = (x1 - x0) - 2 * inset
        tile = np.asarray(src.crop((x0 + inset, y0 + inset, x0 + inset + size, y0 + inset + size))).astype(int)
        h, w, _ = tile.shape
        near = np.abs(tile - np.array([251, 247, 242])).sum(2) < 60
        seen = np.zeros((h, w), bool); q = deque()
        for x in range(w):
            for y in (0, h - 1):
                if near[y, x]: seen[y, x] = True; q.append((y, x))
        for y in range(h):
            for x in (0, w - 1):
                if near[y, x] and not seen[y, x]: seen[y, x] = True; q.append((y, x))
        while q:
            y, x = q.popleft()
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w and not seen[ny, nx] and near[ny, nx]:
                    seen[ny, nx] = True; q.append((ny, nx))
        a = Image.fromarray(np.where(seen, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))
        mask = Image.new('L', (w, h), 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=int(w * 0.13), fill=255)
        a = Image.fromarray(np.minimum(np.asarray(a), np.asarray(mask)))
        img = Image.fromarray(tile.astype(np.uint8)).convert('RGBA'); img.putalpha(a)
        img = img.resize((192, 192), Image.LANCZOS)
        img.save(f'{out_dir}/{names[r][c]}.png')
        for band in (0, 2):
            sheet.alpha_composite(img, (c * 200 + 4, (r + band) * 200 + 4))
sheet.save(f'{out_dir}/_preview.png')

# Then: for f in public/cardio/*.png; do cwebp -quiet -q 86 -alpha_q 100 "$f" -o "${f%.png}.webp" && rm "$f"; done

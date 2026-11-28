// Builds public/body from the two figure sheets (front, back): a clean base figure per side, one mask per muscle
// cut from each highlighted figure and lined up to the base by outline, and a lookup image for taps.
// Usage: node scripts/body-map/build.mjs <front-sheet.png> <back-sheet.png> public/body
// Panel numbers and the back sheet's row bands below match the sheets this was made from.
import { readPng, writePng } from "./png.mjs";
import fs from "node:fs";
const [frontSheet, backSheet, outDir] = process.argv.slice(2);
fs.mkdirSync(`${outDir}/masks`, { recursive: true });

function findFigures(img, solidRow = () => true) {
  const { width: w, height: h, data } = img;
  const seen = new Uint8Array(w * h), figs = [];
  const solid = (i) => data[i * 4 + 3] > 128 && solidRow((i / w) | 0);
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !solid(s)) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0; const stack = [s]; seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) if (j >= 0 && j < w * h && !seen[j] && solid(j) && Math.abs((j % w) - x) <= 1) { seen[j] = 1; stack.push(j); }
    }
    if (y1 - y0 > 300) figs.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 });
  }
  return figs.sort((a, b) => (Math.abs(a.y0 - b.y0) > 100 ? a.y0 - b.y0 : a.x0 - b.x0));
}
// How strongly a pixel is the purple highlight, 0..1.
const purple = (r, g, b) => Math.max(0, Math.min(1, (Math.min(b - g, (r - g) * 1.6) - 22) / 55));
const sample = (img, x, y) => { const xi = Math.max(0, Math.min(img.width - 1, Math.round(x))), yi = Math.max(0, Math.min(img.height - 1, Math.round(y))); const i = (yi * img.width + xi) * 4; return img.data.subarray(i, i + 4); };

function buildSide(name, sheet, figs, baseIndex, regions, donors, opts = {}) {
  const base = figs[baseIndex], pad = 3;
  const W = base.w + 1 + pad * 2, H = base.h + 1 + pad * 2;
  const at = (fig, bx, by) => sample(sheet, fig.x0 + ((bx - pad) / base.w) * fig.w, fig.y0 + ((by - pad) / base.h) * fig.h);
  const inBand = opts.inBand || (() => true);
  // Base figure, with any purple painted over from a donor figure that has none there.
  const out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sy = base.y0 + y - pad, sx = base.x0 + x - pad;
    let px = inBand(sy) ? [...sample(sheet, sx, sy)] : [0, 0, 0, 0];
    if (px[3] < 190) px = [0, 0, 0, 0]; // drop the sheet's soft shadow, keep the outlined figure
    if (px[3] > 0 && purple(px[0], px[1], px[2]) > 0.02) {
      for (const d of donors) { const q = at(figs[d], x, y); if (purple(q[0], q[1], q[2]) <= 0.02 && q[3] > 128) { px = [q[0], q[1], q[2], px[3]]; break; } }
    }
    out.set(px, (y * W + x) * 4);
  }
  writePng(`${outDir}/${name}.png`, { width: W, height: H, data: out });
  // One mask per muscle, lined up to the base figure; plus a lookup map (red channel = muscle number) for taps.
  const masks = {};
  for (const [idx, id] of Object.entries(regions)) {
    const m = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (out[(y * W + x) * 4 + 3] < 128) continue;
      const q = at(figs[idx], x, y);
      if (q[3] > 128) m[y * W + x] = purple(q[0], q[1], q[2]);
    }
    masks[id] = m;
  }
  for (const [id, minus] of Object.entries(opts.subtract || {})) masks[id] = masks[id].map((v, i) => Math.max(0, v - masks[minus][i] * 1.5));
  for (const [id, parts] of Object.entries(opts.split || {})) splitMask(masks, id, parts, W, H);
  const ids = Object.keys(masks), map = Buffer.alloc(W * H * 4);
  for (const id of ids) {
    const img = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) { img[i * 4] = img[i * 4 + 1] = img[i * 4 + 2] = 255; img[i * 4 + 3] = Math.round(masks[id][i] * 255); }
    writePng(`${outDir}/masks/${name}-${id}.png`, { width: W, height: H, data: img });
  }
  for (let i = 0; i < W * H; i++) {
    let best = -1, bv = 0.3;
    ids.forEach((id, k) => { if (masks[id][i] > bv) { bv = masks[id][i]; best = k; } });
    if (best >= 0) { map[i * 4] = best + 1; map[i * 4 + 3] = 255; }
  }
  writePng(`${outDir}/${name}-map.png`, { width: W, height: H, data: map });
  const cover = Object.fromEntries(ids.map((id) => [id, Math.round(masks[id].reduce((t, v) => t + v, 0))]));
  return { width: W, height: H, regions: ids, cover };
}

// Where a pixel sits inside a muscle, 0..1: ty down the muscle's box, cy down its column, ox outward along its row
// (from the body's midline, each half on its own).
function places(m, W, H) {
  const on = (i) => m[i] > 0.2, cx = W / 2;
  const col = Array.from({ length: W }, () => [H, 0]), row = Array.from({ length: H * 2 }, () => [W, 0]), count = new Array(H).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!on(y * W + x)) continue;
    count[y]++;
    col[x][0] = Math.min(col[x][0], y); col[x][1] = Math.max(col[x][1], y);
    const r = row[y * 2 + (x < cx ? 0 : 1)], d = Math.abs(x - cx);
    r[0] = Math.min(r[0], d); r[1] = Math.max(r[1], d);
  }
  // The box is the longest unbroken run of rows, ignoring stray specks; column and row extents are smoothed so cuts don't zigzag.
  let y0 = 0, y1 = 0;
  for (let y = 0, start = -1; y <= H; y++) {
    if (y < H && count[y]) { if (start < 0) start = y; continue; }
    if (start >= 0 && y - 1 - start > y1 - y0) [y0, y1] = [start, y - 1];
    start = -1;
  }
  const smooth = (ext, k, step = 1) => ext.map((e, i) => {
    const near = [];
    for (let j = i - k * step; j <= i + k * step; j += step) if (ext[j] && ext[j][1] > ext[j][0]) near.push(ext[j]);
    return near.length ? [near.reduce((t, n) => t + n[0], 0) / near.length, near.reduce((t, n) => t + n[1], 0) / near.length] : e;
  });
  const cols = smooth(col, 6), rowsX = smooth(row, 4, 2);
  const t = (v, [a, b]) => (b > a ? Math.max(0, Math.min(1, (v - a) / (b - a))) : 0);
  return (i) => {
    const x = i % W, y = (i / W) | 0;
    return { ty: t(y, [y0, y1]), cy: t(y, cols[x]), ox: t(Math.abs(x - cx), rowsX[y * 2 + (x < cx ? 0 : 1)]) };
  };
}
// Soft step across a cut, so neighbouring parts blend instead of leaving a seam.
const past = (v, cut, soft = 0.08) => Math.max(0, Math.min(1, (v - cut) / soft + 0.5));

// Carves finer muscles out of one: each part takes its share by weight, the parent keeps the rest (or is renamed).
function splitMask(masks, id, parts, W, H) {
  const m = masks[id], at = places(m, W, H), { rest, ...named } = parts;
  delete masks[id];
  const left = Float32Array.from(m);
  for (const [part, weight] of Object.entries(named)) {
    masks[part] = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) if (m[i]) { const v = m[i] * weight(at(i)); masks[part][i] = v; left[i] -= v; }
  }
  masks[rest || id] = left.map((v) => Math.max(0, v));
}

const front = readPng(frontSheet), back = readPng(backSheet);
const frontFigs = findFigures(front);
const backBand = (y) => y <= 437 || (y >= 505 && y <= 903);
const backFigs = findFigures(back, backBand);
console.log("figures", frontFigs.length, backFigs.length);
const meta = {
  front: buildSide("front", front, frontFigs, 0,
    { 1: "chest", 2: "shoulders", 3: "biceps", 4: "forearms", 5: "abs", 6: "obliques", 7: "quads", 8: "calves", 10: "adductors", 11: "hipflexors" },
    [9, 1, 7], {
      subtract: { chest: "shoulders" },
      split: {
        // Pecs by height down each column: clavicular (upper), sternal (middle), costal (lower).
        chest: { upperchest: (p) => 1 - past(p.cy, 0.36), lowerchest: (p) => past(p.cy, 0.7), rest: "midchest" },
        // The delt's outer cap is the side head; the rest, toward the chest, the front head.
        shoulders: { sidedelts: (p) => past(p.ox, 0.55), rest: "frontdelts" },
        // Brachialis shows below the biceps on the outer side of the arm.
        biceps: { brachialis: (p) => past(p.ty, 0.62) * past(p.ox, 0.45) },
        // Abs split at the navel.
        abs: { upperabs: (p) => 1 - past(p.ty, 0.52), rest: "lowerabs" },
        calves: { gastrocnemius: (p) => 1 - past(p.cy, 0.58), rest: "soleus" },
      },
    }),
  back: buildSide("back", back, backFigs, 2,
    { 0: "upperback", 1: "lats", 2: "reardelts", 3: "triceps", 4: "lowerback", 5: "glutes", 6: "hamstrings", 7: "calves", 8: "adductors", 9: "abductors", 10: "rotatorcuff" },
    [3, 7, 9, 5], {
      inBand: backBand,
      split: {
        // Traps from the neck over the shoulders; below them, between the shoulder blades, the rhomboids.
        upperback: { rhomboids: (p) => past(p.ty, 0.53), rest: "traps" },
        reardelts: { sidedelts: (p) => past(p.ox, 0.62) },
        // Gastrocnemius is the two-headed bulge; the soleus shows below and beside it.
        calves: { gastrocnemius: (p) => 1 - past(p.cy, 0.62), rest: "soleus" },
      },
    }),
};
console.log(JSON.stringify(meta));

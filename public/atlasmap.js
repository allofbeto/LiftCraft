/* My Atlas: the Map tab. Your runs join up into a network of trails, and every closed loop you complete fills in as a discovered area.
   All of it is worked out here on the device from your own Trail Cards; routes are never sent to a map service. */
const AM_SNAP = 25;        // metres: a trail that ends this close to another counts as joined to it
const AM_BRIDGE = 700;     // metres: the first and last 300 m of a run are hidden, so a loop run ends up with a gap this big at its start
const AM_MIN_AREA = 10000; // square metres: ignore slivers made by GPS wobble
const amD = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const amCross = (s, o) => {
  const rx = s.b[0] - s.a[0], ry = s.b[1] - s.a[1], sx = o.b[0] - o.a[0], sy = o.b[1] - o.a[1], den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = o.a[0] - s.a[0], qy = o.a[1] - s.a[1], t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u, p: [s.a[0] + t * rx, s.a[1] + t * ry] } : null;
};
const amProj = (p, s) => { // nearest point to p on segment s
  const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (dx * dx + dy * dy || 1)));
  const q = [s.a[0] + t * dx, s.a[1] + t * dy]; return { t, q, d: amD(p, q) };
};

// routes: [{ id, no, day, pts: [[lat, lng], ...] }]. Returns the trail network and every area it encloses.
function amBuild(routes, skipId = null) {
  const rs = routes.filter((r) => r.id !== skipId && r.pts.length > 1);
  if (!rs.length) return null;
  const all = rs.flatMap((r) => r.pts), lat0 = all.reduce((t, p) => t + p[0], 0) / all.length, lng0 = all.reduce((t, p) => t + p[1], 0) / all.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const lines = rs.map((r) => ({ id: r.id, no: r.no, day: r.day, m: r.pts.map((p) => [(p[1] - lng0) * kx, -(p[0] - lat0) * ky]) }));
  const segs = [], extra = [];
  lines.forEach((l, ri) => {
    for (let i = 1; i < l.m.length; i++) segs.push({ a: l.m[i - 1], b: l.m[i], r: ri });
    let len = 0; for (let i = 1; i < l.m.length; i++) len += amD(l.m[i - 1], l.m[i]);
    const a = l.m[0], b = l.m.at(-1), gap = amD(a, b);
    l.len = len;
    if (gap <= AM_BRIDGE && len >= 1200 && len >= gap * 2.2) { l.closed = true; if (gap > 0.5) segs.push({ a: b, b: a, r: ri, bridge: true }); }
  });
  // which segments are near which places
  const CELL = 150, bk = new Map(), key = (x, y) => x + "," + y;
  segs.forEach((s, i) => {
    const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / CELL), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / CELL), y0 = Math.floor(Math.min(s.a[1], s.b[1]) / CELL), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = key(x, y); (bk.get(k) || bk.set(k, []).get(k)).push(i); }
  });
  const cuts = segs.map(() => []), link = [], seen = new Set();
  for (const ids of bk.values()) for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
    const i = ids[a], j = ids[b], pk = i * 1e6 + j;
    if (seen.has(pk)) continue; seen.add(pk);
    const s = segs[i], o = segs[j];
    if (s.a === o.a || s.a === o.b || s.b === o.a || s.b === o.b) continue;
    const h = amCross(s, o); if (!h) continue;
    cuts[i].push({ t: h.t, p: h.p }); cuts[j].push({ t: h.u, p: h.p });
    if (s.r !== o.r) link.push([s.r, o.r]);
  }
  // trail ends that stop right next to another trail join onto it
  const ends = [];
  lines.forEach((l, ri) => { ends.push({ p: l.m[0], r: ri }); ends.push({ p: l.m.at(-1), r: ri }); });
  const near = (p, r) => { const cx = Math.floor(p[0] / CELL), cy = Math.floor(p[1] / CELL), ids = new Set(); for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) (bk.get(key(x, y)) || []).forEach((i) => ids.add(i)); return [...ids].filter((i) => segs[i].r !== r); };
  for (const e of ends) {
    let best = null, bd = AM_SNAP;
    for (const i of near(e.p, e.r)) { const q = amProj(e.p, segs[i]); if (q.d < bd) { bd = q.d; best = { i, ...q }; } }
    if (!best) continue;
    e.joined = true; cuts[best.i].push({ t: best.t, p: best.q }); link.push([e.r, segs[best.i].r]);
    if (best.d > 0.5) extra.push({ a: e.p, b: best.q });
  }
  // graph
  const nid = new Map(), nodes = [], adj = [];
  const node = (p) => { const k = Math.round(p[0] * 2) + "," + Math.round(p[1] * 2); let n = nid.get(k); if (n === undefined) { n = nodes.length; nid.set(k, n); nodes.push(p); adj.push(new Set()); } return n; };
  const edge = (p, q) => { const u = node(p), v = node(q); if (u !== v) { adj[u].add(v); adj[v].add(u); } };
  segs.forEach((s, i) => { let prev = s.a; for (const c of cuts[i].sort((x, y) => x.t - y.t)) { edge(prev, c.p); prev = c.p; } edge(prev, s.b); });
  extra.forEach((e) => edge(e.a, e.b));
  // drop dead-end spurs so only real cycles remain
  const alive = nodes.map(() => true), stack = [];
  adj.forEach((s, i) => { if (s.size <= 1) stack.push(i); });
  while (stack.length) { const n = stack.pop(); if (!alive[n]) continue; alive[n] = false; for (const m of adj[n]) { adj[m].delete(n); if (adj[m].size <= 1) stack.push(m); } adj[n].clear(); }
  // walk the edge of every enclosed area
  const N = nodes.length, order = nodes.map((p, i) => [...adj[i]].sort((a, b) => Math.atan2(nodes[a][1] - p[1], nodes[a][0] - p[0]) - Math.atan2(nodes[b][1] - p[1], nodes[b][0] - p[0])));
  const used = new Set(), faces = []; let guard = 0;
  for (let u = 0; u < N; u++) for (const v0 of order[u]) {
    if (used.has(u * N + v0)) continue;
    const poly = []; let a = u, b = v0;
    do { used.add(a * N + b); poly.push(nodes[a]); const L = order[b], c = L[(L.indexOf(a) - 1 + L.length) % L.length]; a = b; b = c; } while (!(a === u && b === v0) && ++guard < 1e6);
    let ar = 0, per = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; ar += p[0] * q[1] - q[0] * p[1]; per += amD(p, q); }
    ar /= 2;
    if (ar > AM_MIN_AREA && ar / (per * per) > 0.012 && ar < 8e7) faces.push({ poly, area: ar, shape: amShape(poly, ar) });
  }
  // which runs are joined to which
  const par = lines.map((_, i) => i), find = (x) => (par[x] === x ? x : (par[x] = find(par[x])));
  link.forEach(([x, y]) => (par[find(x)] = find(y)));
  const size = new Map(); lines.forEach((_, i) => size.set(find(i), (size.get(find(i)) || 0) + 1));
  lines.forEach((l, i) => { l.comp = find(i); l.joined = size.get(find(i)) > 1 || l.closed; });
  const junctions = [], deadEnds = [];
  nodes.forEach((p, i) => { if (alive[i] && adj[i].size >= 3) junctions.push(p); });
  // the nearest gap that, if closed, would join two trails or finish a loop
  const direct = new Set(link.map(([x, y]) => Math.min(x, y) + "," + Math.max(x, y)));
  let nudge = null;
  for (const e of ends) {
    if (e.joined || lines[e.r].closed) continue;
    let bd = 800, pick = null;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]; if (s.bridge) continue;
      if (s.r === e.r || direct.has(Math.min(s.r, e.r) + "," + Math.max(s.r, e.r))) continue;
      const q = amProj(e.p, s), d = q.d * (lines[s.r].comp === lines[e.r].comp ? 0.6 : 1);
      if (q.d > AM_SNAP && d < bd) { bd = d; pick = { a: e.p, b: q.q, d: q.d, same: lines[s.r].comp === lines[e.r].comp }; }
    }
    if (pick && (!nudge || bd < nudge.score)) nudge = { ...pick, score: bd };
  }
  lines.forEach((l) => { if (!l.closed) { deadEnds.push(l.m[0], l.m.at(-1)); } });
  return { lat0, lng0, kx, ky, lines, faces, shapes: [...new Set(faces.map((f) => f.shape).filter(Boolean))], m2: faces.reduce((t, f) => t + f.area, 0), loops: faces.length, connected: lines.filter((l) => l.joined).length, junctions, deadEnds, nudge };
}

/* ---------- shapes: a closed loop that makes a recognisable figure is collected ---------- */
const AM_SHAPES = ["Triangle", "Box", "Pentagon", "Hexagon", "Circle", "Star"];
const amDP = (pts, eps) => {
  if (pts.length < 3) return pts.slice();
  const a = pts[0], b = pts.at(-1); let md = 0, mi = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = amProj(pts[i], { a, b }).d; if (d > md) { md = d; mi = i; } }
  if (md <= eps) return [a, b];
  return amDP(pts.slice(0, mi + 1), eps).slice(0, -1).concat(amDP(pts.slice(mi), eps));
};
function amShape(poly, area) {
  if (poly.length < 3) return null;
  let per = 0; for (let i = 0; i < poly.length; i++) per += amD(poly[i], poly[(i + 1) % poly.length]);
  let far = 0, fd = 0; for (let i = 1; i < poly.length; i++) { const d = amD(poly[0], poly[i]); if (d > fd) { fd = d; far = i; } }
  const eps = Math.max(12, Math.sqrt(area) * 0.07);
  const ring = amDP(poly.slice(0, far + 1), eps).slice(0, -1).concat(amDP(poly.slice(far).concat([poly[0]]), eps).slice(0, -1));
  const n = ring.length; let reflex = 0;
  for (let i = 0; i < n; i++) { const p = ring[(i + n - 1) % n], q = ring[i], r = ring[(i + 1) % n]; if ((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) < 0) reflex++; }
  if (reflex >= 4 && n >= 8 && n <= 12 && reflex >= n / 2 - 1) return "Star";
  if (reflex > 0) return null;
  if ((4 * Math.PI * area) / (per * per) > 0.8 && n >= 7) return "Circle";
  return { 3: "Triangle", 4: "Box", 5: "Pentagon", 6: "Hexagon" }[n] || null;
}
// How much of your neighbourhood (a circle about 2 miles across, around the middle of your runs) is lit up.
function amExplored(D) {
  const R = 3000, S = 100, bandHalf = 130, lit = new Set(), key = (x, y) => x + "," + y;
  for (const l of D.lines) for (let i = 1; i < l.m.length; i++) {
    const [x0, y0] = l.m[i - 1], [x1, y1] = l.m[i], n = Math.max(1, Math.ceil(amD(l.m[i - 1], l.m[i]) / (S / 2)));
    for (let k = 0; k <= n; k++) { const x = x0 + ((x1 - x0) * k) / n, y = y0 + ((y1 - y0) * k) / n; for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) lit.add(key(Math.round(x / S) + dx, Math.round(y / S) + dy)); }
  }
  const bb = D.faces.map((f) => { const xs = f.poly.map((p) => p[0]), ys = f.poly.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; });
  const inPoly = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > pt[1]) !== (poly[j][1] > pt[1]) && pt[0] < ((poly[j][0] - poly[i][0]) * (pt[1] - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c; return c; };
  let total = 0, on = 0;
  for (let cx = -R / S; cx <= R / S; cx++) for (let cy = -R / S; cy <= R / S; cy++) {
    const x = cx * S, y = cy * S; if (x * x + y * y > R * R) continue; total++;
    if (lit.has(key(cx, cy))) { on++; continue; }
    for (let i = 0; i < D.faces.length; i++) { const b = bb[i]; if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inPoly([x, y], D.faces[i].poly)) { on++; break; } }
  }
  return Math.min(100, Math.max(on ? 1 : 0, Math.round((on / total) * 100)));
}
const amArea = (m2, imp) => { const v = imp ? m2 / 2589988 : m2 / 1e6; return v >= 10 ? v.toFixed(1) : v.toFixed(2); };
const amDist = (m, imp) => (imp ? (m >= 160 ? `${(m / 1609.344).toFixed(1)} mi` : `${Math.round(m * 3.281 / 10) * 10} ft`) : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);

/* ---------- the My Atlas screen ---------- */
const am = { recent: [], data: null, imp: true, routes: null, stale: true, tab: "map", total: 0 };
function amSwitch(tab) {
  am.tab = tab;
  const root = document.querySelector(".cs-atlas"); if (!root) return;
  root.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== tab));
  root.querySelectorAll(".am-tabs button").forEach((b) => { b.classList.toggle("on", b.dataset.v === tab); b.setAttribute("aria-selected", String(b.dataset.v === tab)); });
  if (tab === "runs") { if (atlas.stale) atlasLoad(false); }
  else amLoad(tab);
}
async function amLoad(tab) {
  const host = document.querySelector(`.cs-atlas [data-pane=${tab}]`);
  if (!host) return;
  if (am.stale || !am.data) {
    host.innerHTML = `<span class="skel skel-panel"></span><span class="skel skel-panel"></span>`;
    try {
      const [{ routes }, { cards, totals }] = await Promise.all([api("routes?map=1"), api("routes?limit=3")]);
      const c = cards[0]; am.recent = cards; am.routes = routes; am.imp = c?.distanceUnit !== "km"; am.total = totals.cards; am.data = amBuild(routes); am.explored = am.data ? amExplored(am.data) : 0; am.stale = false;
    } catch (ex) { host.innerHTML = ""; return toast(ex.message || "Couldn't load your Atlas.", { error: true }); }
  }
  await tilesProbe();
  if (tab === "map") amMapDraw(host); else amChallenges(host);
  if (!am.routes?.length) amIntro();
}

// A quick three-slide tour for an empty Atlas.
function amIntro() {
  if (document.querySelector(".am-intro")) return;
  const S = [
    { t: "Track an outdoor activity", p: "Turn on “Track with GPS” on a run, ride, walk or hike. Your route becomes a Trail Card.",
      art: '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="46" class="f"/><path d="M26 82c14-6 18-30 34-30s14 22 34 8" class="l"/><circle cx="26" cy="82" r="5" class="d"/><circle cx="94" cy="60" r="5" class="d"/></svg>' },
    { t: "Close a loop, light it up", p: "Finish near where you started and everything inside lights up as a discovered area. Crossing old trails counts too.",
      art: '<svg viewBox="0 0 120 120"><path d="M30 40l40-12 24 30-18 40-40-8z" class="f"/><path d="M30 40l40-12 24 30-18 40-40-8z" class="l"/><circle cx="30" cy="40" r="5" class="d"/></svg>' },
    { t: "Lift the clouds", p: "Each trail clears the fog around it. Collect shapes, grow your Explored %, and finish challenges.",
      art: '<svg viewBox="0 0 120 120"><path d="M30 84a16 16 0 0 1 4-31 22 22 0 0 1 42-4 18 18 0 0 1 14 35z" class="f"/><rect x="50" y="62" width="20" height="16" rx="4" class="d"/><path d="M54 62v-6a6 6 0 0 1 12 0v6" class="l"/></svg>' },
  ];
  const el = document.createElement("div");
  el.className = "am-intro"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "How My Atlas works");
  el.innerHTML = `<button type="button" class="am-intro-skip" data-ai="skip">Skip</button>
    <div class="am-intro-track">${S.map((x, i) => `<section><div class="am-intro-art">${x.art}</div><h2>${x.t}</h2><p>${x.p}</p></section>`).join("")}</div>
    <div class="am-intro-dots">${S.map((_, i) => `<i${i ? "" : ' class="on"'}></i>`).join("")}</div>
    <button type="button" class="am-intro-next" data-ai="next">Next</button>`;
  document.body.append(el);
  const tr = el.querySelector(".am-intro-track"), dots = [...el.querySelectorAll(".am-intro-dots i")], nx = el.querySelector(".am-intro-next");
  const idx = () => Math.round(tr.scrollLeft / tr.clientWidth);
  const sync = () => { const i = idx(); dots.forEach((d, k) => d.classList.toggle("on", k === i)); nx.textContent = i === S.length - 1 ? "Let’s go" : "Next"; };
  tr.addEventListener("scroll", sync, { passive: true });
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ai]"); if (!b) return;
    if (b.dataset.ai === "next" && idx() < S.length - 1) return tr.scrollTo({ left: (idx() + 1) * tr.clientWidth, behavior: "smooth" });
    sheetOut(el);
  });
}

const AM_ICON = {
  map: '<svg viewBox="0 0 24 24"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 22s7-6.3 7-12a7 7 0 0 0-14 0c0 5.7 7 12 7 12z"/><circle cx="12" cy="10" r="2.6"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  trail: '<svg viewBox="0 0 24 24"><path d="M4 18l5-7 4 4 7-9"/><circle cx="4" cy="18" r="1.6"/><circle cx="9" cy="11" r="1.6"/><circle cx="13" cy="15" r="1.6"/><circle cx="20" cy="6" r="1.6"/></svg>',
  fit: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 22c4 0 7-2.7 7-6.6 0-3-1.8-4.6-3-6.2-.4 1.3-1.2 2-2 2.2.4-3.200-.6-6.200-3.200-8.400.2 3-1.600 4.600-3.200 6.600C6.200 11.700 5 13.400 5 15.400 5 19.300 8 22 12 22z"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
};
const amMini = (pts) => { // a run's outline as a little picture
  const { pts: xy } = rtFit(pts, 60, 44, 6, 6, 6);
  return `<svg viewBox="0 0 60 44" aria-hidden="true"><path d="${xy.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("")}"/></svg>`;
};

function amMapDraw(host) {
  const D = am.data, imp = am.imp;
  if (!D) { host.innerHTML = `<div class="am-empty"><div class="am-ico big">${AM_ICON.map}</div><b>Your Atlas is waiting</b><p>Turn on “Track with GPS” on an outdoor run, ride, walk or hike and your trails light up here. Close a loop to discover an area, and clouds lift as you explore.</p></div>`; return; }
  const xs = [], ys = []; for (const l of D.lines) for (const p of l.m) { xs.push(p[0]); ys.push(p[1]); }
  const pad = 260, minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad, minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad, AR = 1.12, bw = maxX - minX, bh = maxY - minY;
  let W = Math.max(bw, 2400), H = W * AR; if (H < bh) { H = bh; W = bh / AR; }
  const cx0 = (minX + maxX) / 2, cy0 = (minY + maxY) / 2, full = { x: cx0 - W / 2, y: cy0 - H / 2, w: W, h: H };
  const path = (m, close) => m.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(0)},${p[1].toFixed(0)}`).join("") + (close ? "Z" : "");
  const areas = D.faces.map((f) => path(f.poly, true)).join(""), routes = D.lines.map((l) => `<path d="${path(l.m)}" data-id="${l.id}"/>`).join(""), routes0 = D.lines.map((l) => `<path d="${path(l.m)}"/>`).join("");
  const nodes = D.junctions.map((p) => `<circle cx="${p[0].toFixed(0)}" cy="${p[1].toFixed(0)}" class="am-node"/>`).join("") + D.deadEnds.map((p) => `<circle cx="${p[0].toFixed(0)}" cy="${p[1].toFixed(0)}" class="am-end"/>`).join("");
  const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > pt[1]) !== (poly[j][1] > pt[1]) && pt[0] < ((poly[j][0] - poly[i][0]) * (pt[1] - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c; return c; };
  // a few padlocks resting on the clouds, wherever nothing has been uncovered yet
  const gs = Math.max(900, full.w / 4.2); let locks = "";
  for (let gx = Math.ceil(full.x / gs) * gs + gs / 2; gx < full.x + full.w; gx += gs) for (let gy = Math.ceil(full.y / gs) * gs + gs / 2; gy < full.y + full.h; gy += gs) {
    const jx = gx + Math.sin(gx * 7 + gy) * gs * 0.18, jy = gy + Math.cos(gy * 5 + gx) * gs * 0.18, pt = [jx, jy];
    if (D.faces.some((f) => inside(pt, f.poly)) || D.lines.some((l) => { for (let i = 1; i < l.m.length; i++) if (amProj(pt, { a: l.m[i - 1], b: l.m[i] }).d < 520) return true; return false; })) continue;
    locks += `<g transform="translate(${jx.toFixed(0)},${jy.toFixed(0)})"><g class="am-lock"><path d="M-6,-1V-5a6,6 0 0 1 12,0V-1"/><rect x="-9" y="-1" width="18" height="14" rx="3"/></g></g>`;
  }
  const n = D.nudge, W2 = full.w;
  const shapesTxt = `${D.shapes.length}`;
  host.innerHTML = `<div class="am-top"><div class="am-pill wide"><i class="am-ico">${AM_ICON.map}</i><div><small>Explored</small><b>${am.explored}%</b></div><span class="am-prog" role="progressbar" aria-label="Explored" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${am.explored}"><i style="width:${Math.max(4, am.explored)}%"></i></span></div>
      <div class="am-pill"><i class="am-ico">${AM_ICON.pin}</i><div><small>Areas</small><b>${D.loops}</b></div></div>
      <div class="am-pill"><i class="am-ico">${AM_ICON.star}</i><div><small>Shapes</small><b>${shapesTxt}</b></div></div></div>
    <div class="am-map"><svg class="am-svg" viewBox="${full.x} ${full.y} ${full.w} ${full.h}" role="img" aria-label="Your Atlas map: ${am.explored} percent explored, ${D.loops} discovered area${D.loops === 1 ? "" : "s"}">
      <defs><filter id="amsoft" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="0.0022" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="${Math.round(W2 * 0.07)}"/><feGaussianBlur stdDeviation="${Math.round(W2 * 0.012)}"/></filter>
        <mask id="ammask"><rect x="${full.x}" y="${full.y}" width="${full.w}" height="${full.h}" fill="#fff"/><g filter="url(#amsoft)"><path d="${areas}" fill="#000"/><g class="am-reveal">${routes0}</g></g></mask></defs>
      <rect x="${full.x}" y="${full.y}" width="${full.w}" height="${full.h}" class="am-ground"/><g class="am-streets"><path d="${(() => { let d = ""; for (let t = -full.w; t < full.w * 2; t += 170) d += `M${full.x + t},${full.y - 200}l${full.h * 0.3},${full.h + 400}M${full.x - 200},${full.y + t * 0.9}l${full.w + 400},${-full.w * 0.18}`; return d; })()}"/></g><g class="am-tiles"></g>
      <rect x="${full.x}" y="${full.y}" width="${full.w}" height="${full.h}" class="am-tint"/>
      <path d="${areas}" class="am-area"/>
      <g mask="url(#ammask)"><rect x="${full.x}" y="${full.y}" width="${full.w}" height="${full.h}" class="am-cloud"/><g class="am-locks">${locks}</g></g>
      <g class="am-routes"><g class="am-glow">${routes}</g><g class="am-core">${routes}</g>
      ${n ? `<path d="M${n.a[0].toFixed(0)},${n.a[1].toFixed(0)}L${n.b[0].toFixed(0)},${n.b[1].toFixed(0)}" class="am-gap"/>` : ""}
      <g class="am-nodes">${nodes}</g></g></svg>
      <div class="am-ctl"><button type="button" data-am="tiles" aria-label="Real map layer" ${tilesAvailable() ? `aria-pressed="${tilesOn()}"` : "disabled"} class="${tilesOn() ? "on" : ""}">${AM_ICON.layers}</button><button type="button" data-am="focus" aria-label="Zoom to your latest run">${AM_ICON.target}</button><button type="button" data-am="trails" aria-label="Show or hide trails" aria-pressed="true" class="on">${AM_ICON.trail}</button><button type="button" data-am="fit" aria-label="Show everything">${AM_ICON.fit}</button></div>
      <div class="am-zoom"><button type="button" data-am="in" aria-label="Zoom in">+</button><button type="button" data-am="out" aria-label="Zoom out">−</button></div>
      <p class="am-chip" aria-live="polite" hidden></p>${tilesCredit()}</div>
    ${n ? `<button type="button" class="am-nudge" data-am="gap"><i aria-hidden="true">○—○</i><span><b>You’re close to another discovery!</b><small>Connect two existing trails to uncover another area. The gap is about ${amDist(n.d, imp)}.</small></span></button>` : D.loops ? "" : `<div class="am-nudge static"><i aria-hidden="true">○—○</i><span><b>Close a loop to discover an area</b><small>Run or ride a shape and finish near where you started. Everything inside lights up.</small></span></div>`}
    <section class="am-recent"><div class="am-rh"><b><i class="am-ico flame">${AM_ICON.flame}</i>Recent Runs</b><button type="button" data-tc="tab" data-v="runs">See All ${AM_ICON.chev}</button></div>
      <div class="am-rl">${am.recent.map((c, i) => `<button type="button" class="am-run${i === 0 ? " on" : ""}" data-tc="open" data-id="${c.id}" aria-label="${esc(c.name)}, ${esc(tcDateShort(c.day))}, ${esc(tcDist(c))}">${amMini(c.pts)}<span><b>${esc(keyToDate(c.day).toLocaleDateString("en-US", { month: "short", day: "numeric" }))}</b><small>${esc(tcDist(c))}</small></span></button>`).join("")}</div></section>
    ${D.shapes.length ? `<p class="am-shapes">Shapes collected: ${AM_SHAPES.map((x) => `<span class="${D.shapes.includes(x) ? "got" : ""}">${x}</span>`).join("")}</p>` : ""}
    <p class="am-note">Drawn on your phone from your own cards and never sent to a map service. The first and last 300 m of every run stay hidden, so a loop is closed with a straight line across that gap. Only you can see this. ${tilesOn() ? "The real map loads background images for the area you’re viewing through our server; your routes are never part of that." : ""}</p>`;
  const svg = host.querySelector("svg.am-svg"), chip = host.querySelector(".am-chip"), v = { ...full };
  const upd = mapTiles(svg, svg.querySelector(".am-tiles"), { dark: false, mpu: 1, fromLL: (la, lo) => [(lo - D.lng0) * D.kx, -(la - D.lat0) * D.ky], toLL: (x, y) => [D.lat0 - y / D.ky, D.lng0 + x / D.kx] });
  const apply = () => { svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); const u = v.w / (svg.getBoundingClientRect().width || 300); svg.style.setProperty("--nr", u * 5.5); svg.style.setProperty("--ls", u * 1.7); upd(v); };
  const zoom = (f, cx = v.x + v.w / 2, cy = v.y + v.h / 2) => { const w = Math.min(full.w, Math.max(full.w / 60, v.w * f)), h = w * (full.h / full.w); v.x = Math.min(full.x + full.w - w, Math.max(full.x, cx - (cx - v.x) * (w / v.w))); v.y = Math.min(full.y + full.h - h, Math.max(full.y, cy - (cy - v.y) * (h / v.h))); v.w = w; v.h = h; apply(); };
  const toSvg = (e) => { const r = svg.getBoundingClientRect(); return [v.x + ((e.clientX - r.left) / r.width) * v.w, v.y + ((e.clientY - r.top) / r.height) * v.h]; };
  const ptrs = new Map(); let last = null, moved = 0;
  svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; last = ptrs.size === 2 ? Math.hypot(...[...ptrs.values()].reduce((p, q) => [p[0] - q[0], p[1] - q[1]])) : null; });
  svg.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    if (ptrs.size === 2) { ptrs.set(e.pointerId, [e.clientX, e.clientY]); const [p1, p2] = [...ptrs.values()], d = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]); if (last) { const mid = toSvg({ clientX: (p1[0] + p2[0]) / 2, clientY: (p1[1] + p2[1]) / 2 }); zoom(last / d, mid[0], mid[1]); } last = d; moved = 99; return; }
    const r = svg.getBoundingClientRect(); moved += Math.abs(e.clientX - p[0]) + Math.abs(e.clientY - p[1]);
    v.x = Math.min(full.x + full.w - v.w, Math.max(full.x, v.x - ((e.clientX - p[0]) / r.width) * v.w)); v.y = Math.min(full.y + full.h - v.h, Math.max(full.y, v.y - ((e.clientY - p[1]) / r.height) * v.h)); apply(); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  });
  svg.addEventListener("pointerup", (e) => {
    const tap = moved < 6 && ptrs.size === 1; ptrs.delete(e.pointerId); last = null; if (!tap) return;
    const pt = toSvg(e), reach = v.w * 0.04; let best = null, bd = reach;
    for (const l of D.lines) for (let i = 1; i < l.m.length; i++) { const q = amProj(pt, { a: l.m[i - 1], b: l.m[i] }); if (q.d < bd) { bd = q.d; best = l; } }
    if (best) return tcOpen(best.id);
    const f = D.faces.find((f) => inside(pt, f.poly));
    chip.hidden = !f; if (f) chip.textContent = `${f.shape ? f.shape + " · " : "Discovered area · "}${amArea(f.area, imp)} ${imp ? "sq. mi" : "sq. km"}`;
  });
  svg.addEventListener("pointercancel", (e) => { ptrs.delete(e.pointerId); last = null; });
  svg.addEventListener("wheel", (e) => { e.preventDefault(); const [x, y] = toSvg(e); zoom(e.deltaY > 0 ? 1.15 : 0.87, x, y); }, { passive: false });
  const fly = (b, minW) => { const w = Math.min(full.w, Math.max(minW, (b[2] - b[0]) * 1.6, ((b[3] - b[1]) * 1.6) / (full.h / full.w))), h = w * (full.h / full.w), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; Object.assign(v, { w, h, x: Math.min(full.x + full.w - w, Math.max(full.x, cx - w / 2)), y: Math.min(full.y + full.h - h, Math.max(full.y, cy - h / 2)) }); apply(); };
  host.addEventListener("click", (e) => {
    const b = e.target.closest("[data-am]"); if (!b) return; const k = b.dataset.am;
    if (k === "in") zoom(0.7); else if (k === "out") zoom(1.4); else if (k === "fit") { Object.assign(v, full); apply(); }
    else if (k === "trails") { const on = svg.classList.toggle("hide-routes"); b.classList.toggle("on", !on); b.setAttribute("aria-pressed", String(!on)); }
    else if (k === "focus") { const l = D.lines[0], px = l.m.map((p) => p[0]), py = l.m.map((p) => p[1]); fly([Math.min(...px), Math.min(...py), Math.max(...px), Math.max(...py)], 700); }
    else if (k === "tiles") { localStorage.setItem("tr-realmap", tilesOn() ? "0" : "1"); b.classList.toggle("on", tilesOn()); b.setAttribute("aria-pressed", String(tilesOn())); upd(v); }
    else if (k === "gap" && n) { fly([Math.min(n.a[0], n.b[0]), Math.min(n.a[1], n.b[1]), Math.max(n.a[0], n.b[0]), Math.max(n.a[1], n.b[1])], 500); svg.classList.remove("pulse"); void svg.getBoundingClientRect(); svg.classList.add("pulse"); host.querySelector(".am-map").scrollIntoView({ block: "nearest" }); }
  });
  apply();
}

function amChallenges(host) {
  const D = am.data, imp = am.imp, loops = D?.loops || 0, area = D ? D.m2 / (imp ? 2589988 : 1e6) : 0, joined = D?.connected || 0, cards = am.total;
  const goals = [
    ["Close your first loop", "Run or ride a shape and finish near the start.", loops, 1, ""],
    ["Connect 3 trails", "Run so that your routes cross or meet.", joined, 3, " runs"],
    ["Discover 1 square " + (imp ? "mile" : "kilometre"), "Add up every area you have closed.", area, 1, imp ? " sq. mi" : " sq. km"],
    ["Close 5 loops", "Five separate discovered areas.", loops, 5, " loops"],
    ["Collect 3 shapes", "Close loops that make a triangle, box, pentagon, hexagon, circle or star.", D?.shapes.length || 0, 3, " shapes"],
    ["Collect 10 Trail Cards", "Every GPS-tracked activity is a card.", cards, 10, " cards"],
    ["Collect 25 Trail Cards", "A whole shelf of places.", cards, 25, " cards"],
  ];
  host.innerHTML = `<div class="am-goals">${goals.map(([t, d, cur, goal, unit]) => { const p = Math.min(1, cur / goal), done = cur >= goal; return `<div class="am-goal${done ? " done" : ""}"><div><b>${done ? "✓ " : ""}${t}</b><small>${d}</small></div><div class="am-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(goal, +cur.toFixed(2))}"><i style="width:${Math.round(p * 100)}%"></i></div><small class="am-prog">${done ? "Done" : `${+cur.toFixed(2)} of ${goal}${unit}`}</small></div>`; }).join("")}</div>`;
}

// After a run: did this card close a loop or reveal new ground?
async function revealGain(id) {
  try {
    const { routes } = await api("routes?map=1"), { cards: [c] = [] } = await api("routes?limit=1"), imp = c?.distanceUnit !== "km";
    const A = amBuild(routes), B = amBuild(routes, id), dl = (A?.loops || 0) - (B?.loops || 0), da = (A?.m2 || 0) - (B?.m2 || 0);
    if (dl > 0 && da > 0) return { text: `${dl > 1 ? `${dl} loops closed` : "Loop closed"}! +${amArea(da, imp)} ${imp ? "sq. mi" : "sq. km"} discovered` };
  } catch { /* fall through */ }
  const g = await fogGain(id);
  return g ? { text: g.first ? `Your map begins: ${g.text} uncovered` : `+${g.text} of new ground uncovered` } : null;
}

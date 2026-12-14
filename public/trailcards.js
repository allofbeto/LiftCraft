/* Trail Cards and the Trail Atlas.
   Every GPS-tracked run or ride becomes a collectible card, drawn from the saved run itself (so the same run always gives
   the same card). Your routes are always drawn on your own device and are never sent to a map service. The optional real-world
   basemap only loads background map images for the area on screen.
   The Atlas is the album of every card. Cards are private: only their owner can read them. */

const RT_FAKE = (n) => { let a = n >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
// Fit points [lat, lng] into a box, keeping their real proportions. proj() puts any other point on the same drawing.
const rtFit = (points, W, H, padX, padT, padB) => {
  const lat0 = points.reduce((t, p) => t + p[0], 0) / points.length, k = Math.cos(lat0 * Math.PI / 180);
  const xy = points.map((p) => [p[1] * k, -p[0]]);
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(...xs) - minX || 1e-6, h = Math.max(...ys) - minY || 1e-6;
  const sc = Math.min((W - padX * 2) / w, (H - padT - padB) / h), ox = (W - w * sc) / 2, oy = padT + (H - padT - padB - h * sc) / 2;
  return { pts: xy.map(([x, y]) => [ox + (x - minX) * sc, oy + (y - minY) * sc]), pxPerM: sc / 111195 };
};
function csCountUp(el, to, fmt, ms = 1100) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => { const p = Math.min(1, (t - t0) / ms); el.textContent = fmt(to * (1 - (1 - p) ** 3)); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}


/* ---------- real-world basemap (optional) ----------
   Background images for the area on screen come through our own server (src/tiles.js); your routes are drawn here, on top. */
const MAP_TILES = { url: "/api/tiles/{z}/{x}/{y}.png", credit: "\u00a9 MapTiler \u00a9 OpenStreetMap contributors", minZ: 3, maxZ: 17 };
// The server says whether a map key is set up. Tiles come through our own server, which keeps the provider's key secret.
let tilesReady = null;
const tilesProbe = async () => { if (tilesReady !== null) return; try { tilesReady = (await api("tiles/status")).on; } catch { /* try again next time */ } };
const tilesAvailable = () => tilesReady === true;
const tilesOn = () => tilesAvailable() && localStorage.getItem("tr-realmap") !== "0";
const tileX = (lng, z) => Math.floor(((lng + 180) / 360) * 2 ** z);
const tileY = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const tileLL = (x, y, z) => [(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI, (x / 2 ** z) * 360 - 180];
// Keeps a group of <image> tiles in step with the visible part of an svg. geo: { toLL(x,y), fromLL(lat,lng), mpu (metres per svg unit) }
function mapTiles(svg, layer, geo) {
  const have = new Map();
  return (v) => {
    svg.classList.toggle("real", tilesOn());
    if (!tilesOn()) { layer.replaceChildren(); have.clear(); return; }
    const px = svg.getBoundingClientRect().width || 300, [la, lo] = geo.toLL(v.x + v.w / 2, v.y + v.h / 2);
    const z = Math.max(MAP_TILES.minZ, Math.min(MAP_TILES.maxZ, Math.round(Math.log2((156543.03 * Math.cos((la * Math.PI) / 180)) / ((v.w / px) * geo.mpu)))));
    const [aLa, aLo] = geo.toLL(v.x, v.y), [bLa, bLo] = geo.toLL(v.x + v.w, v.y + v.h);
    const x0 = tileX(Math.min(aLo, bLo), z), x1 = tileX(Math.max(aLo, bLo), z), y0 = tileY(Math.max(aLa, bLa), z), y1 = tileY(Math.min(aLa, bLa), z);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 40) return;
    const want = new Set();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const key = `${z}/${x}/${y}`; want.add(key);
      if (have.has(key)) continue;
      const [nla, nlo] = tileLL(x, y, z), [sla, slo] = tileLL(x + 1, y + 1, z), [ax, ay] = geo.fromLL(nla, nlo), [bx, by] = geo.fromLL(sla, slo);
      const im = document.createElementNS("http://www.w3.org/2000/svg", "image");
      im.setAttribute("href", MAP_TILES.url.replace("{z}", z).replace("{x}", x).replace("{y}", y) + `?s=${geo.dark ?? document.documentElement.dataset.theme !== "light" ? "dark" : "light"}`);
      im.setAttribute("x", ax); im.setAttribute("y", ay); im.setAttribute("width", bx - ax + (bx - ax) * 0.004); im.setAttribute("height", by - ay + (by - ay) * 0.004);
      im.setAttribute("preserveAspectRatio", "none");
      layer.append(im); have.set(key, im);
    }
    for (const [key, im] of have) if (!want.has(key)) { have.delete(key); setTimeout(() => im.remove(), 500); } // old tiles stay a moment so there is no flash
  };
}
const tilesBtn = (a) => (tilesAvailable() ? `<button type="button" ${a} class="${tilesOn() ? "on" : ""}" aria-pressed="${tilesOn()}">Real map</button>` : "");
const tilesCredit = () => (tilesAvailable() ? `<span class="map-credit">${esc(MAP_TILES.credit)}</span>` : "");

/* ---------- the card ---------- */
const TC_VARIANTS = {
  standard: { name: "Standard", note: "A completed GPS-tracked run." },
  daybreak: { name: "Daybreak", note: "Started around local sunrise." },
  nightfall: { name: "Nightfall", note: "Started after local sunset." },
  endurance: { name: "Endurance", note: "Reached a distance milestone." },
};
const tcPrimary = (c) => ["endurance", "daybreak", "nightfall"].find((v) => c.variants.includes(v)) || "standard";
const TC_ICON = {
  daybreak: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18M6 18a6 6 0 0 1 12 0M12 5v3M4.6 9.6l2 2M19.4 9.6l-2 2"/></svg>',
  nightfall: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>',
  endurance: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 7v6c0 4 3.4 6.8 8 8 4.6-1.2 8-4 8-8V7l-8-4Zm-3.5 9.5L12 9l3.5 3.5"/></svg>',
};
const tcInsignias = (c) => [...c.variants.filter((v) => TC_ICON[v]).map((v) => `<span class="tc-ins i-${v}" title="${TC_VARIANTS[v].name}">${TC_ICON[v]}${v === "endurance" && c.milestone ? `<em>${esc(c.milestone.replace(" marathon", ""))}</em>` : ""}</span>`)].join("");
const tcCoords = (c) => (c.lat == null ? "" : `${Math.abs(c.lat).toFixed(1)}°${c.lat < 0 ? "S" : "N"} ${Math.abs(c.lng).toFixed(1)}°${c.lng < 0 ? "W" : "E"}`);
const tcPlace = (c) => c.place || tcCoords(c);
const tcDateShort = (day) => keyToDate(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const tcTime = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const tcDist = (c) => (c.distance ? `${fmtWeightNum(c.distance)} ${c.distanceUnit}` : "–");
const tcPace = (c) => (c.distance ? cardioPace({ durationSec: c.movingSec, distance: c.distance, distanceUnit: c.distanceUnit }) : "–");

// The route, centered and scaled to fit the card, over a faint coordinate grid and a few contour lines.
function tcArt(c, pts) {
  const W = 200, H = 210, rnd = RT_FAKE(c.id * 2654435761);
  let rings = ""; const cx = W * (0.25 + rnd() * 0.5), cy = H * (0.25 + rnd() * 0.5);
  for (let r = 0; r < 4; r++) {
    const base = 26 + r * 28, p1 = rnd() * 6.28, p2 = rnd() * 6.28, a1 = 0.12 + rnd() * 0.08, a2 = 0.05 + rnd() * 0.06;
    let d = "";
    for (let i = 0; i <= 44; i++) { const t = (i / 44) * 6.2832, rr = base * (1 + a1 * Math.sin(3 * t + p1) + a2 * Math.sin(5 * t + p2)); d += `${i ? "L" : "M"}${(cx + rr * Math.cos(t) * 1.2).toFixed(1)},${(cy + rr * Math.sin(t)).toFixed(1)}`; }
    rings += `<path d="${d}Z"/>`;
  }
  let grid = ""; for (let x = 25; x < W; x += 25) grid += `M${x},0V${H}`; for (let y = 25; y < H; y += 25) grid += `M0,${y}H${W}`;
  const { pts: xy } = rtFit(pts, W, H, 28, 28, 28);
  const d = xy.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(""), a = xy[0], b = xy.at(-1);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Route of ${esc(c.name)}" preserveAspectRatio="xMidYMid meet">
    <path d="${grid}" class="tc-grid"/><g class="tc-rings">${rings}</g>
    <path d="M6,16V6H16M${W - 16},6H${W - 6}V16M6,${H - 16}V${H - 6}H16M${W - 16},${H - 6}H${W - 6}V${H - 16}" class="tc-tick"/>
    <path d="${d}" class="tc-halo"/><path d="${d}" class="tc-route"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="4.5" class="tc-start"/><circle cx="${b[0]}" cy="${b[1]}" r="5.5" class="tc-end"/></svg>`;
}

function tcFrontHtml(c, pts) {
  return `<div class="tc-top"><span class="tc-no">No. ${String(c.no).padStart(3, "0")}</span><span class="tc-inss">${tcInsignias(c)}</span></div>
    <div class="tc-art">${tcArt(c, pts)}<span class="tc-coord">${esc(tcCoords(c))}</span></div>
    <div class="tc-name">${esc(c.name)}</div>
    <div class="tc-meta">${esc(tcDateShort(c.day))}${tcPlace(c) ? ` · ${esc(tcPlace(c))}` : ""}</div>
    <div class="tc-stats"><div><small>Distance</small><b>${esc(tcDist(c))}</b></div><div><small>Time</small><b>${fmtCardioTime(c.movingSec)}</b></div><div><small>Pace</small><b>${esc(tcPace(c))}</b></div></div>`;
}
function tcBackHtml(c) {
  const imp = c.distanceUnit === "mi", sp = c.splits || [];
  const rows = sp.slice(0, 12).map(([sec, f], i) => ({ i: i + 1, pace: sec / f, f }));
  const best = rows.length ? Math.min(...rows.map((r) => r.pace)) : 0, worst = rows.length ? Math.max(...rows.map((r) => r.pace)) : 0;
  const fact = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  const elev = c.elevGainM == null ? "Not recorded" : imp ? `${Math.round(c.elevGainM * 3.28084)} ft` : `${c.elevGainM} m`;
  const ach = c.variants.length ? c.variants.map((v) => `<li><b>${TC_VARIANTS[v].name}${v === "endurance" && c.milestone ? ` · ${esc(c.milestone)}` : ""}</b><span>${TC_VARIANTS[v].note}</span></li>`).join("") : `<li><b>Standard</b><span>${TC_VARIANTS.standard.note}</span></li>`;
  return `<div class="tc-top"><span class="tc-no">No. ${String(c.no).padStart(3, "0")}</span><span class="tc-bk">Details</span></div>
    <div class="tc-facts">${fact("Distance", esc(tcDist(c)))}${fact("Moving time", fmtCardioTime(c.movingSec))}${fact("Elapsed time", fmtCardioTime(c.elapsedSec))}${fact("Avg pace", esc(tcPace(c)))}${fact("Elevation gain", elev)}${fact("Best split", rows.length ? fmtCardioTime(Math.round(best)) : "–")}</div>
    <div class="tc-when">${c.startedAt ? `${esc(tcDateShort(c.day))} · ${tcTime(c.startedAt)}${c.endedAt ? ` – ${tcTime(c.endedAt)}` : ""}` : esc(tcDateShort(c.day))}</div>
    <p class="tc-h">Splits per ${imp ? "mile" : "km"}</p>
    <div class="tc-splits">${rows.length ? rows.map((r) => `<div><span>${r.i}${r.f < 1 ? "*" : ""}</span><i style="width:${worst === best ? 100 : Math.round(55 + 45 * (worst - r.pace) / (worst - best))}%"${r.pace === best ? ' class="best"' : ""}></i><b>${fmtCardioTime(Math.round(r.pace))}</b></div>`).join("") + (sp.length > 12 ? `<p class="tc-more">+${sp.length - 12} more</p>` : "") : `<p class="tc-more">No split times for this run.</p>`}</div>
    <p class="tc-h">Earned</p><ul class="tc-ach">${ach}</ul>
    <p class="tc-loc">General location: ${esc(tcCoords(c) || "unknown")}, rounded to about 7 miles.</p>`;
}
const tcClass = (c) => `tc tc-v-${tcPrimary(c)}`;

/* ---------- the open card: flip it, favorite it, rename it, explore the route ---------- */
const tcState = { card: null };
async function tcOpen(id, startFlipped = false) {
  await tilesProbe();
  let c;
  try { ({ card: c } = await api(`sets/${id}/route`)); } catch (ex) { return toast(ex.message || "Couldn't open that Trail Card.", { error: true }); }
  tcState.card = c;
  const had = document.querySelector(".tc-modal"); had?.remove();
  const m = document.createElement("div");
  m.className = "tc-modal"; if (had) m.style.animation = "none"; // swapping one open card for another: no second slide m.setAttribute("role", "dialog"); m.setAttribute("aria-label", `Trail Card ${c.no}`);
  m.innerHTML = `<div class="tc-sheet">
    <div class="cs-top"><b>Trail Card</b><button type="button" class="icon-btn close-x" data-tc="close" aria-label="Close">✕</button></div>
    <div class="tc-flipwrap"><div class="tc-flip${startFlipped ? " flipped" : ""}" data-tc="flip" role="button" tabindex="0" aria-label="Flip the card">
      <div class="${tcClass(c)} tc-face">${tcFrontHtml(c, c.points)}</div>
      <div class="${tcClass(c)} tc-face tc-backface">${tcBackHtml(c)}</div></div></div>
    <div class="tc-actions">
      <button type="button" data-tc="flip">↻ Flip</button>
      <button type="button" data-tc="fav" aria-pressed="${c.favorite}" class="${c.favorite ? "on" : ""}">${c.favorite ? "★ Favorite" : "☆ Favorite"}</button>
      <button type="button" data-tc="edit">Rename</button></div>
    <form class="tc-edit" hidden><label>Name<input name="name" maxlength="40" value="${esc(c.renamed ? c.name : "")}" placeholder="${esc(c.activity)}"></label>
      <label>Location label <small>optional · shown on the card</small><input name="place" maxlength="40" value="${esc(c.place)}" placeholder="${esc(tcCoords(c) || "e.g. Brackenridge Park")}"></label>
      <p class="tc-note">Your distance, time and pace stay exactly as recorded.</p>
      <div><button type="submit" class="tc-save">Save</button><button type="button" data-tc="editx">Cancel</button></div></form>
    <h3 class="tc-mh">Route map</h3>
    <div class="tc-map" data-map></div>
    <button type="button" class="tc-del" data-tc="del">Delete this card</button></div>`;
  m.addEventListener("click", (e) => { if (e.target === m) sheetOut(m); });
  m.querySelector(".tc-edit").addEventListener("submit", tcSaveEdit);
  document.body.append(m);
  tcMapMount(m.querySelector("[data-map]"), c);
}
const tcFlip = () => document.querySelector(".tc-modal .tc-flip")?.classList.toggle("flipped");
async function tcSaveEdit(e) {
  e.preventDefault();
  const c = tcState.card, f = e.currentTarget;
  try {
    await api(`sets/${c.id}/route`, { method: "PUT", body: { name: f.name.value, place: f.place.value } });
    await tcOpen(c.id);
    atlas.stale = true; am.stale = true; if (document.querySelector(".cs-atlas")) atlasLoad(false);
    toast("Card updated");
  } catch (ex) { toast(ex.message || "Couldn't save that.", { error: true }); }
}
async function tcFavorite(btn) {
  const c = tcState.card, to = !c.favorite;
  try {
    await api(`sets/${c.id}/route`, { method: "PUT", body: { favorite: to } });
    c.favorite = to; btn.classList.toggle("on", to); btn.setAttribute("aria-pressed", String(to)); btn.textContent = to ? "★ Favorite" : "☆ Favorite";
    const m = atlas.cards.find((x) => x.id === c.id); if (m) m.favorite = to;
    atlas.stale = true; am.stale = true; if (document.querySelector(".cs-atlas")) atlasLoad(false);
  } catch (ex) { toast(ex.message || "Couldn't save that.", { error: true }); }
}
async function tcDelete() {
  const c = tcState.card;
  if (!confirm("Delete this Trail Card? The run stays in your history.")) return;
  try {
    await api(`sets/${c.id}/route`, { method: "DELETE" });
    sheetOut(document.querySelector(".tc-modal"));
    for (const list of [cs?.hist, cs?.today]) for (const s of list || []) if (s.id === c.id) s.hasRoute = false;
    document.querySelectorAll(`[data-cs="route"][data-id="${c.id}"]`).forEach((x) => x.remove());
    if (document.querySelector(".cs-atlas")) atlasLoad(false); else atlas.stale = true; am.stale = true;
    refreshTrailDays(); cardioTrailsCard();
    toast("Trail Card deleted");
  } catch (ex) { toast(ex.message || "Couldn't delete the card.", { error: true }); }
}

// The full route, with markers along the way. Drag to move, pinch or scroll to zoom, tap to read the distance at that point.
function tcMapMount(host, c) {
  const pts = c.points, imp = c.distanceUnit === "mi", W = 320, H = 300;
  const { pts: xy, pxPerM } = rtFit(pts, W, H, 36, 36, 46);
  const d = xy.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  const seg = xy.map((p, i) => (i ? Math.hypot(p[0] - xy[i - 1][0], p[1] - xy[i - 1][1]) : 0)), cum = [0];
  seg.forEach((s, i) => { if (i) cum.push(cum[i - 1] + s / pxPerM); });
  const total = cum.at(-1) || 1, unitM = imp ? 1609.344 : 1000;
  let grid = ""; const g = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((m) => m * pxPerM >= 46) || 5000, gp = g * pxPerM;
  for (let x = xy[0][0] % gp; x < W; x += gp) grid += `M${x.toFixed(1)},0V${H}`; for (let y = xy[0][1] % gp; y < H; y += gp) grid += `M0,${y.toFixed(1)}H${W}`;
  const steps = imp ? [0.1, 0.25, 0.5, 1, 2, 5] : [0.1, 0.25, 0.5, 1, 2, 5, 10], step = steps.find((s) => total / (s * unitM) <= 7) || 10;
  let marks = "", n = 1, at = step * unitM;
  for (let i = 1; i < xy.length && at < total - 40; i++) {
    while (cum[i] >= at && at < total - 40) {
      const f = (at - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1), x = xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * f, y = xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * f;
      marks += `<g class="tm-mk"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/><text x="${x.toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="middle">${+(n * step).toFixed(2)}</text></g>`;
      n++; at = n * step * unitM;
    }
  }
  const SC = imp ? [[50, "50 ft", 15.24], [100, "100 ft", 30.48], [200, "200 ft", 60.96], [500, "500 ft", 152.4], [1000, "1,000 ft", 304.8], [2000, "2,000 ft", 609.6], [5280, "1 mi", 1609.344]] : [[20, "20 m", 20], [50, "50 m", 50], [100, "100 m", 100], [200, "200 m", 200], [500, "500 m", 500], [1000, "1 km", 1000], [2000, "2 km", 2000]];
  const sc = SC.filter((s) => s[2] * pxPerM <= 90).at(-1) || SC[0], a = xy[0], b = xy.at(-1);
  host.innerHTML = `<svg class="tm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Route map">
    <rect width="${W}" height="${H}" class="tm-bg"/><g class="tm-tiles"></g><path d="${grid}" class="tm-grid"/>
    <g class="tm-world"><path d="${d}" class="tm-halo"/><path d="${d}" class="tm-line" pathLength="1"/>${marks}
      <circle cx="${a[0]}" cy="${a[1]}" r="5" class="tm-a"/><text x="${a[0]}" y="${Math.max(14, a[1] - 10)}" text-anchor="middle" class="tm-fl">START</text>
      <circle cx="${b[0]}" cy="${b[1]}" r="6" class="tm-b"/><text x="${b[0]}" y="${Math.max(14, b[1] - 11)}" text-anchor="middle" class="tm-fl">FINISH</text>
      <circle r="5" class="tm-probe" hidden/></g>
    <g class="tm-n" transform="translate(22,24)"><path d="M0,-10L5,5L0,2L-5,5Z"/><text y="18" text-anchor="middle">N</text></g>
    <g class="tm-sc" transform="translate(16,${H - 18})"><path d="M0,-4V0H${(sc[2] * pxPerM).toFixed(1)}V-4"/><text y="-8">${sc[1]}</text></g></svg>
    <p class="tm-read" aria-live="polite">Drag to move · pinch or scroll to zoom · tap the line to read the distance</p>
    <div class="tm-btns"><button type="button" data-tm="in" aria-label="Zoom in">+</button><button type="button" data-tm="out" aria-label="Zoom out">−</button><button type="button" data-tm="reset">Reset</button><button type="button" data-tm="replay">↻ Replay</button>${tilesBtn('data-tm="tiles"')}</div>${tilesCredit()}`;
  const svg = host.querySelector("svg"), probe = svg.querySelector(".tm-probe"), read = host.querySelector(".tm-read");
  const kk = Math.cos((pts.reduce((t, p) => t + p[0], 0) / pts.length) * Math.PI / 180), S = pxPerM * 111195, p0 = xy[0], q0 = pts[0];
  const upd = mapTiles(svg, svg.querySelector(".tm-tiles"), { dark: true, mpu: 1 / pxPerM, fromLL: (la, lo) => [p0[0] + (lo - q0[1]) * kk * S, p0[1] - (la - q0[0]) * S], toLL: (x, y) => [q0[0] - (y - p0[1]) / S, q0[1] + (x - p0[0]) / (kk * S)] });
  const v = { x: 0, y: 0, w: W, h: H }, apply = () => { svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); upd(v); };
  const zoom = (f, cx = v.x + v.w / 2, cy = v.y + v.h / 2) => { const w = Math.min(W, Math.max(W / 12, v.w * f)), h = w * (H / W); v.x = Math.min(W - w, Math.max(0, cx - (cx - v.x) * (w / v.w))); v.y = Math.min(H - h, Math.max(0, cy - (cy - v.y) * (h / v.h))); v.w = w; v.h = h; apply(); };
  const toSvg = (e) => { const r = svg.getBoundingClientRect(); return [v.x + ((e.clientX - r.left) / r.width) * v.w, v.y + ((e.clientY - r.top) / r.height) * v.h]; };
  const ptrs = new Map(); let last = null, moved = 0;
  svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; last = ptrs.size === 2 ? Math.hypot(...[...ptrs.values()].reduce((p, q) => [p[0] - q[0], p[1] - q[1]])) : null; });
  svg.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const r = svg.getBoundingClientRect();
    if (ptrs.size === 2) {
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const [p1, p2] = [...ptrs.values()], dist = Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
      if (last) { const mid = toSvg({ clientX: (p1[0] + p2[0]) / 2, clientY: (p1[1] + p2[1]) / 2 }); zoom(last / dist, mid[0], mid[1]); }
      last = dist; moved = 99; return;
    }
    const dx = ((e.clientX - p[0]) / r.width) * v.w, dy = ((e.clientY - p[1]) / r.height) * v.h; moved += Math.abs(e.clientX - p[0]) + Math.abs(e.clientY - p[1]);
    v.x = Math.min(W - v.w, Math.max(0, v.x - dx)); v.y = Math.min(H - v.h, Math.max(0, v.y - dy)); apply(); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  });
  const up = (e) => {
    const wasTap = moved < 6 && ptrs.size === 1; ptrs.delete(e.pointerId); last = null;
    if (!wasTap) return;
    const [x, y] = toSvg(e); let bi = 0, bd = 1e9;
    xy.forEach((q, i) => { const dd = Math.hypot(q[0] - x, q[1] - y); if (dd < bd) { bd = dd; bi = i; } });
    if (bd * (v.w / W) > 24) { probe.hidden = true; return; }
    probe.hidden = false; probe.setAttribute("cx", xy[bi][0]); probe.setAttribute("cy", xy[bi][1]);
    read.textContent = `${+(cum[bi] / unitM).toFixed(2)} ${imp ? "mi" : "km"} from the start`;
  };
  svg.addEventListener("pointerup", up); svg.addEventListener("pointercancel", (e) => { ptrs.delete(e.pointerId); last = null; });
  svg.addEventListener("wheel", (e) => { e.preventDefault(); const [x, y] = toSvg(e); zoom(e.deltaY > 0 ? 1.15 : 0.87, x, y); }, { passive: false });
  svg.addEventListener("dblclick", () => { v.x = 0; v.y = 0; v.w = W; v.h = H; apply(); });
  host.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tm]"); if (!b) return;
    if (b.dataset.tm === "in") zoom(0.7); else if (b.dataset.tm === "out") zoom(1.4);
    else if (b.dataset.tm === "tiles") { localStorage.setItem("tr-realmap", tilesOn() ? "0" : "1"); b.classList.toggle("on", tilesOn()); b.setAttribute("aria-pressed", String(tilesOn())); apply(); }
    else if (b.dataset.tm === "reset") { v.x = 0; v.y = 0; v.w = W; v.h = H; apply(); }
    else { svg.classList.remove("go"); void svg.getBoundingClientRect(); svg.classList.add("go"); }
  });
  svg.classList.add("go"); upd(v);
}

/* ---------- the reveal, right after a run is saved ---------- */
async function tcReveal(id) {
  let c;
  try { ({ card: c } = await api(`sets/${id}/route`)); } catch { return; }
  document.querySelector(".tc-reveal")?.remove();
  const el = document.createElement("div");
  el.className = "tc-reveal"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "New Trail Card");
  const special = c.variants.map((v) => TC_VARIANTS[v].name).join(" · ");
  el.innerHTML = `<div class="tc-revbox"><p class="tc-revk">New Trail Card</p>
    <div class="tc-flipwrap"><div class="tc-flip flipped"><div class="${tcClass(c)} tc-face">${tcFrontHtml(c, c.points)}</div><div class="tc tc-face tc-backface tc-cover"><span class="tc-covermark">TORCHREP</span><span class="tc-coversub">TRAIL CARD</span></div></div></div>
    <p class="tc-revn">No. ${String(c.no).padStart(3, "0")}${special ? ` · ${special}` : ""}</p>
    <p class="tc-revfog" hidden></p>
    <div class="tc-revbtns"><button type="button" class="tc-add" data-tc="revadd">Add to My Atlas</button><button type="button" class="tc-link" data-tc="revopen">Open card</button></div></div>`;
  document.body.append(el);
  setTimeout(() => el.querySelector(".tc-flip")?.classList.remove("flipped"), 650);
  el.dataset.id = id;
  revealGain(id).then((g) => { const p = el.querySelector(".tc-revfog"); if (g && p) { p.textContent = g.text; p.hidden = false; } });
}

/* ---------- the Trail Atlas ---------- */
const atlas = { cards: [], matching: 0, totals: null, sort: "date", dir: "desc", variant: "", fav: false, group: "month", day: null, hasMore: false, busy: false, stale: true };
const ATLAS_SORTS = [["date", "Date"], ["distance", "Distance"], ["pace", "Pace"], ["duration", "Time"]];
const ATLAS_FILTERS = [["", "All"], ["fav", "★ Favorites"], ["daybreak", "Daybreak"], ["nightfall", "Nightfall"], ["endurance", "Endurance"]];

async function atlasLoad(more = false) {
  if (atlas.busy) return;
  atlas.busy = true;
  try {
    const q = new URLSearchParams({ sort: atlas.sort, dir: atlas.dir, limit: "24", offset: String(more ? atlas.cards.length : 0) });
    if (atlas.variant) q.set("variant", atlas.variant); if (atlas.fav) q.set("fav", "1"); if (atlas.day) q.set("day", atlas.day);
    const r = await api(`routes?${q}`);
    atlas.cards = more ? [...atlas.cards, ...r.cards] : r.cards;
    atlas.matching = r.matching; atlas.totals = r.totals; atlas.hasMore = r.hasMore; atlas.stale = false;
    atlasDraw(!more);
  } catch (ex) { toast(ex.message || "Couldn't load My Atlas.", { error: true }); }
  atlas.busy = false;
}
function atlasGroups() {
  if (atlas.sort !== "date" || atlas.group === "none") return [["", atlas.cards]];
  const by = new Map();
  for (const c of atlas.cards) {
    const k = atlas.group === "year" ? c.day.slice(0, 4) : c.day.slice(0, 7);
    (by.get(k) || by.set(k, []).get(k)).push(c);
  }
  return [...by].map(([k, cs]) => [atlas.group === "year" ? k : new Date(Number(k.slice(0, 4)), Number(k.slice(5)) - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }), cs]);
}
const tcMiniHtml = (c, i) => `<button type="button" class="tc-mini" style="--i:${i}" data-tc="open" data-id="${c.id}" aria-label="Trail Card ${c.no}, ${esc(c.name)}, ${esc(tcDateShort(c.day))}">
  <div class="${tcClass(c)}">${tcFrontHtml(c, c.pts)}</div>${c.favorite ? '<i class="tc-star" aria-hidden="true">★</i>' : ""}</button>`;
function atlasDraw(animate = true) {
  const el = document.querySelector(".cs-atlas .atlas-body");
  if (!el) return;
  const t = atlas.totals, imp = (atlas.cards[0]?.distanceUnit || "mi") === "mi", u = imp ? 1609.344 : 1000;
  if (!t?.cards && !atlas.day && !atlas.fav && !atlas.variant) { el.innerHTML = `<p class="cs-first">No Trail Cards yet. Turn on “Track with GPS” before an outdoor run or ride, and every run you finish becomes a card here.</p>`; return; }
  const sel = (v, cur, label, act) => `<button type="button" data-tc="${act}" data-v="${v}" class="${cur ? "on" : ""}">${label}</button>`;
  let i = 0;
  el.innerHTML = `<div class="atlas-hero"><div><small>Cards</small><b data-n="${t.cards}">0</b></div><div><small>Distance</small><b data-n="${t.meters / u}" data-d="1" data-u="${imp ? "mi" : "km"}">0</b></div><div><small>Time</small><b data-t="${t.movingSec}">0:00</b></div></div>
    <div class="atlas-bar"><div class="cs-units" role="group" aria-label="Sort by">${ATLAS_SORTS.map(([k, l]) => sel(k, atlas.sort === k, l, "sort")).join("")}<button type="button" data-tc="dir" aria-label="${atlas.dir === "desc" ? "Descending" : "Ascending"}">${atlas.dir === "desc" ? "↓" : "↑"}</button></div>
      <div class="cs-units atlas-filters" role="group" aria-label="Filter">${ATLAS_FILTERS.map(([k, l]) => sel(k, k === "fav" ? atlas.fav : k === atlas.variant && !atlas.fav, l, "filter")).join("")}</div>
      ${atlas.sort === "date" ? `<div class="cs-units" role="group" aria-label="Group by">${[["month", "By month"], ["year", "By year"], ["none", "All"]].map(([k, l]) => sel(k, atlas.group === k, l, "group")).join("")}</div>` : ""}</div>
    ${atlas.day ? `<p class="atlas-day">Showing ${esc(tcDateShort(atlas.day))} <button type="button" data-tc="clearday">Show all</button></p>` : ""}
    ${atlas.cards.length ? atlasGroups().map(([h, cs]) => `${h ? `<h3 class="atlas-h">${esc(h)}<small>${cs.length} card${cs.length === 1 ? "" : "s"}</small></h3>` : ""}<div class="atlas-grid${animate ? "" : " still"}">${cs.map((c) => tcMiniHtml(c, i++ % 8)).join("")}</div>`).join("") : `<p class="cs-first">No cards match.</p>`}
    ${atlas.hasMore ? `<div class="atlas-more"><button type="button" class="cs-finish" data-tc="more">Show more cards</button></div>` : ""}`;
  el.querySelectorAll("[data-n]").forEach((n) => csCountUp(n, Number(n.dataset.n), n.dataset.d ? (v) => `${fmtWeightNum(+v.toFixed(1))} ${n.dataset.u}` : (v) => String(Math.round(v)), animate ? 900 : 0));
  el.querySelectorAll("[data-t]").forEach((n) => csCountUp(n, Number(n.dataset.t), (v) => { const s = Math.round(v), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`; }, animate ? 900 : 0));
}
function openAtlas(day = null) {
  closeAtlas();
  Object.assign(atlas, { day, stale: true }); am.stale = true;
  const el = document.createElement("div");
  el.className = "cs cs-atlas"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "My Atlas");
  el.innerHTML = `<div class="cs-top"><b>My Atlas</b><button type="button" class="icon-btn close-x" data-tc="atlasclose" aria-label="Close">\u2715</button></div>
    <div class="am-tabs" role="tablist">${[["map", "Map"], ["runs", "Runs"], ["challenges", "Challenges"]].map(([k, l]) => `<button type="button" role="tab" data-tc="tab" data-v="${k}">${l}</button>`).join("")}</div>
    <div data-pane="map" hidden></div><div class="atlas-body" data-pane="runs" hidden></div><div data-pane="challenges" hidden></div>`;
  document.body.append(el); document.body.classList.add("cs-open");
  amSwitch(day ? "runs" : "map");
}
// Sheets slide up when they open and slide back down when they close.
function sheetOut(el, done) {
  if (!el || el.classList.contains("sheet-out")) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.remove(); done?.(); return; }
  el.classList.add("sheet-out");
  setTimeout(() => { el.remove(); done?.(); }, 260);
}
function closeAtlas(slide = false) {
  const el = document.querySelector(".cs-atlas"), fin = () => { if (!cs && !document.querySelector(".cs-atlas")) document.body.classList.remove("cs-open"); };
  if (slide) sheetOut(el, fin); else { el?.remove(); fin(); }
}
// The map icon on a day: one card opens straight away, several open as the Atlas for that day.
async function tcDay(day) {
  try {
    const r = await api(`routes?limit=30&day=${day}`);
    if (!r.cards.length) return toast("No Trail Card for that day.");
    if (r.cards.length === 1) return tcOpen(r.cards[0].id);
    openAtlas(day);
  } catch (ex) { toast(ex.message || "Couldn't open that day's card.", { error: true }); }
}
// The days that show a map icon on the Home path.
async function refreshTrailDays() {
  try { const { days } = await api("routes?days=1"); if (typeof journeyTrails !== "undefined") { journeyTrails = new Set(days); refreshHomeGame?.(); } } catch { /* the icons just wait */ }
}
// The doorway on the Cardio page: only shown once there is a card to look back on.
async function cardioTrailsCard() {
  try {
    const r = await api("routes?limit=1");
    document.querySelector(".cd-trails")?.remove();
    const goal = document.querySelector(".cd-goal");
    if (!goal || current?.view !== "cardio") return;
    const c = r.cards[0];
    goal.insertAdjacentHTML("afterend", `<button type="button" class="cd-trails" data-cs="trails">
      <span class="cd-tr-map" aria-hidden="true">${c ? tcArt(c, c.pts) : `<i class="cd-tr-ico">${AM_ICON.map}</i>`}</span>
      <span class="cd-tr-txt"><b>My Atlas</b><small>${c ? `${r.totals.cards} Trail Card${r.totals.cards === 1 ? "" : "s"} \u00b7 latest ${esc(tcDateShort(c.day))}` : "See how mapping your runs works"}</small></span>
      <span class="cs-hc-go" aria-hidden="true">\u203a</span></button>`);
  } catch { /* the card just waits */ }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-tc]");
  if (!b) return;
  const k = b.dataset.tc;
  if (k === "close") return sheetOut(document.querySelector(".tc-modal"));
  if (k === "flip") { e.stopPropagation(); return tcFlip(); }
  if (k === "fav") return tcFavorite(b);
  if (k === "edit") { const f = document.querySelector(".tc-edit"); f.hidden = !f.hidden; return f.querySelector("input")?.focus(); }
  if (k === "editx") return (document.querySelector(".tc-edit").hidden = true);
  if (k === "del") return tcDelete();
  if (k === "open") return tcOpen(Number(b.dataset.id));
  if (k === "atlasclose") return closeAtlas(true);
  if (k === "tab") return amSwitch(b.dataset.v);
  if (k === "sort") { atlas.sort = b.dataset.v; atlas.dir = atlas.sort === "pace" ? "asc" : "desc"; return atlasLoad(false); }
  if (k === "dir") { atlas.dir = atlas.dir === "desc" ? "asc" : "desc"; return atlasLoad(false); }
  if (k === "filter") { const v = b.dataset.v; atlas.fav = v === "fav"; atlas.variant = v === "fav" ? "" : v; return atlasLoad(false); }
  if (k === "group") { atlas.group = b.dataset.v; return atlasDraw(false); }
  if (k === "clearday") { atlas.day = null; return atlasLoad(false); }
  if (k === "more") return atlasLoad(true);
  if (k === "revadd" || k === "revopen") {
    const el = document.querySelector(".tc-reveal"), id = Number(el?.dataset.id); el?.remove();
    if (k === "revopen") return tcOpen(id);
    atlas.stale = true; am.stale = true; toast("Added to My Atlas");
  }
});
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".tc-flip")) { e.preventDefault(); tcFlip(); } });

/* ---------- the Explored Map: every run uncovers ground, everything else stays in the fog ---------- */
const FOG_CELL = 160; // metres per square of ground
// Turn all saved routes into the squares they touched. Core squares are where you actually went; the halo is what you could see around you.
function fogCompute(routes, skipId = null) {
  const all = routes.filter((r) => r.pts.length > 1);
  if (!all.length) return null;
  const pts0 = all.flatMap((r) => r.pts), lat0 = pts0.reduce((t, p) => t + p[0], 0) / pts0.length, lng0 = pts0.reduce((t, p) => t + p[1], 0) / pts0.length;
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
  const mx = (p) => [(p[1] - lng0) * kx, -(p[0] - lat0) * ky];
  const core = new Map(), halo = new Map(), lines = [];
  all.forEach((r, ri) => { // newest first; the order is only used for tinting
    const m = r.pts.map(mx); if (r.id !== skipId) lines.push({ id: r.id, no: r.no, day: r.day, m });
    for (let i = 1; i < m.length; i++) {
      const [x0, y0] = m[i - 1], [x1, y1] = m[i], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (FOG_CELL / 2)));
      for (let k = 0; k <= n; k++) {
        const cx = Math.floor((x0 + (x1 - x0) * k / n) / FOG_CELL), cy = Math.floor((y0 + (y1 - y0) * k / n) / FOG_CELL), key = cx + "," + cy;
        if (r.id !== skipId && !core.has(key)) core.set(key, ri);
        else if (r.id !== skipId && ri > core.get(key)) core.set(key, ri); // oldest card to reach it
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const hk = (cx + dx) + "," + (cy + dy); if (!halo.has(hk)) halo.set(hk, 1); }
      }
    }
  });
  // Regions: groups of squares with less than about 1.6 km of gap between them.
  const keys = [...core.keys()], seen = new Set(); let regions = 0;
  for (const k0 of keys) {
    if (seen.has(k0)) continue; regions++; const st = [k0]; seen.add(k0);
    while (st.length) {
      const [cx, cy] = st.pop().split(",").map(Number);
      for (let dx = -10; dx <= 10; dx++) for (let dy = -10; dy <= 10; dy++) { const k = (cx + dx) + "," + (cy + dy); if (core.has(k) && !seen.has(k)) { seen.add(k); st.push(k); } }
    }
  }
  return { core, halo, lines, regions, m2: core.size * FOG_CELL * FOG_CELL, lat0, lng0, kx, ky };
}
const fogArea = (m2, imp) => { const v = imp ? m2 / 2589988 : m2 / 1e6; return `${v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)} ${imp ? "mi²" : "km²"}`; };

// After a run: how much new ground did this card uncover?
async function fogGain(id) {
  try {
    const { routes } = await api("routes?map=1"), all = fogCompute(routes), before = fogCompute(routes, id);
    if (!all) return null;
    const { cards: [c] } = await api("routes?limit=1"), imp = c?.distanceUnit !== "km", gain = all.m2 - (before?.m2 || 0);
    return gain > 0 ? { text: fogArea(gain, imp), first: !before } : null;
  } catch { return null; }
}

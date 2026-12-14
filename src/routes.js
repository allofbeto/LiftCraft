// Trail Cards: every GPS-tracked outdoor run or ride becomes a collectible card. Location is the most sensitive thing
// the app holds, so:
//  - a route and its card belong to the owner only (every query filters by user_id; nothing else reads set_routes);
//  - the start and end of the run are trimmed (TRIM_M) before anything is stored, so a route never points at someone's door;
//  - only a simplified polyline of ~1 m coordinates is kept, with no per-point times;
//  - the card's "general location" is the start rounded to 0.1 degree (about 11 km), never the exact place;
//  - the client's points are never trusted: ranges, counts, size and speed are all checked here.
// The card itself is not stored as a picture: it is drawn from this row, so the same run always gives the same card.

import { json } from "./util.js";

const TRIM_M = 300; // cut from each end
const MAX_IN = 6000; // points accepted from the app
const MAX_OUT = 400; // points kept
const MAX_SPEED = 25; // m/s between two readings (a fast cyclist is ~15); faster is a GPS jump
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

// GPS tracking is only for outdoor running and biking. (The app also hides the switch for anything else.)
const OUTDOOR = /\b(run|running|jog|jogging|bik|bike|biking|bicycl|cycl|cycling|ride|riding)/i;
const INDOOR = /stationary|recumbent|spin|treadmill|indoor|elliptical|trainer|machine|exercise bike|air bike|assault|peloton|stair/i;
export const trackable = (name) => OUTDOOR.test(name || "") && !INDOOR.test(name || "");
const isRide = (name) => /bik|bicycl|cycl|ride|riding/i.test(name || "");

export function haversine(a, b) {
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const pathLength = (pts) => pts.reduce((t, p, i) => (i ? t + haversine(pts[i - 1], p) : 0), 0);

// Points the app sent: [[lat, lng, movingSeconds?, altitude?], ...]. Returns clean points, or null when it isn't a route.
function clean(raw) {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_IN) return null;
  const out = [];
  let prevT = null;
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const lat = Number(p[0]), lng = Number(p[1]);
    const t = p[2] == null ? null : Number(p[2]), alt = p[3] == null ? null : Number(p[3]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const pt = [lat, lng, Number.isFinite(t) ? t : null, Number.isFinite(alt) && Math.abs(alt) < 9000 ? alt : null];
    const last = out.at(-1);
    if (last) {
      const d = haversine(last, pt);
      if (d < 3) continue; // standing still
      const dt = pt[2] != null && prevT != null ? pt[2] - prevT : null;
      if (dt != null && dt > 0 && d / dt > MAX_SPEED) continue; // a GPS jump
    }
    out.push(pt);
    prevT = pt[2];
  }
  return out.length >= 2 ? out : null;
}

// Cut `m` meters off the start of a path.
function trimStart(pts, m) {
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    run += haversine(pts[i - 1], pts[i]);
    if (run >= m) return pts.slice(i);
  }
  return [];
}

// Douglas-Peucker in meters (a flat approximation is fine at this scale).
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const k = Math.cos(rad(pts[0][0])) * 111320, kLat = 110540;
  const xy = pts.map((p) => [p[1] * k, p[0] * kLat]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0, idx = -1;
    const [ax, ay] = xy[a], dx = xy[b][0] - ax, dy = xy[b][1] - ay, len = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      // a shape that comes back to its start has its two ends on top of each other, so measure from that one point
      const d = len < 1 ? Math.hypot(xy[i][0] - ax, xy[i][1] - ay) : Math.abs(dy * (xy[i][0] - ax) - dx * (xy[i][1] - ay)) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > eps && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Seconds for each mile or kilometer, from the moving time at each point: [[seconds, fraction of a full unit], ...].
function splitsOf(pts, unitM) {
  if (pts.some((p) => p[2] == null)) return null;
  const out = [];
  let cum = 0, next = unitM, tPrev = pts[0][2];
  for (let i = 1; i < pts.length; i++) {
    const d = haversine(pts[i - 1], pts[i]), t0 = pts[i - 1][2], t1 = pts[i][2];
    if (d <= 0) continue;
    while (cum + d >= next) {
      const f = (next - cum) / d, tAt = t0 + f * (t1 - t0);
      out.push([Math.max(1, Math.round(tAt - tPrev)), 1]); tPrev = tAt; next += unitM;
    }
    cum += d;
  }
  const rest = cum - (next - unitM), tEnd = pts.at(-1)[2];
  if (rest > unitM * 0.1) out.push([Math.max(1, Math.round(tEnd - tPrev)), +(rest / unitM).toFixed(2)]);
  return out.length ? out.slice(0, 200) : null;
}

// Climb in meters, when the phone reported altitude. Smoothed, and a change under 3 m is ignored (altitude is noisy).
function elevationGain(pts) {
  const alts = pts.map((p) => p[3]).filter((a) => a != null);
  if (alts.length < 20 || alts.length < pts.length * 0.6) return null;
  const sm = alts.map((_, i) => { const w = alts.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length; });
  let ref = sm[0], gain = 0;
  for (const a of sm) {
    if (a - ref >= 3) { gain += a - ref; ref = a; } else if (ref - a >= 3) ref = a;
  }
  return Math.round(gain);
}

// Sunrise and sunset in ms (UTC) for the day around `ms`, at a place (the NOAA sunrise equation).
function sunEvents(lat, lng, ms) {
  const out = [];
  for (let off = -1; off <= 1; off++) {
    const n = Math.ceil(ms / 86400000 + off + 2440587.5 - 2451545.0 + 0.0008);
    const Js = n - lng / 360, M = (357.5291 + 0.98560028 * Js) % 360, Mr = rad(M);
    const C = 1.9148 * Math.sin(Mr) + 0.02 * Math.sin(2 * Mr) + 0.0003 * Math.sin(3 * Mr);
    const lam = rad((M + C + 180 + 102.9372) % 360);
    const Jt = 2451545.0 + Js + 0.0053 * Math.sin(Mr) - 0.0069 * Math.sin(2 * lam);
    const sinD = Math.sin(lam) * Math.sin(rad(23.4397)), cosD = Math.cos(Math.asin(sinD));
    const cosW = (Math.sin(rad(-0.833)) - Math.sin(rad(lat)) * sinD) / (Math.cos(rad(lat)) * cosD);
    if (Math.abs(cosW) > 1) continue; // polar day or night
    const w = (Math.acos(cosW) * 180) / Math.PI / 360, toMs = (j) => (j - 2440587.5) * 86400000;
    out.push({ rise: toMs(Jt - w), set: toMs(Jt + w) });
  }
  return out;
}

const MIN = 60000;
// Which special treatments this run earns. A run can earn several, and always has a card.
export function variantsFor({ startedAt, lat, lng, meters, name }) {
  const v = [];
  if (Number.isFinite(startedAt) && startedAt > 0) {
    const ev = sunEvents(lat, lng, startedAt);
    if (ev.some((e) => startedAt >= e.rise - 45 * MIN && startedAt <= e.rise + 75 * MIN)) v.push("daybreak");
    else {
      const lastSet = ev.map((e) => e.set).filter((t) => t <= startedAt).sort((a, b) => b - a)[0];
      const nextRise = ev.map((e) => e.rise).filter((t) => t > startedAt).sort((a, b) => a - b)[0];
      if (lastSet != null && (nextRise == null || startedAt < nextRise - 45 * MIN)) v.push("nightfall");
    }
  }
  if (enduranceLabel(meters, name)) v.push("endurance");
  return v;
}
// A distance milestone: 5K, 10K, a half or a full marathon for runs; 25, 50, 100 km and a century for rides.
const RUN_MARKS = [[42195, "Marathon"], [21097.5, "Half marathon"], [10000, "10K"], [5000, "5K"]];
const RIDE_MARKS = [[160934, "Century"], [100000, "100 km"], [50000, "50 km"], [25000, "25 km"]];
export const enduranceLabel = (meters, name) => (isRide(name) ? RIDE_MARKS : RUN_MARKS).find(([m]) => meters >= m)?.[1] || null;

// Returns what to store, or null when there is nothing worth keeping (too short once the ends are cut).
export function prepareRoute(raw, { unitM = 1609.344, name = "" } = {}) {
  const pts = clean(raw);
  if (!pts) return null;
  const meters = pathLength(pts);
  if (meters < TRIM_M * 2 + 100) return null; // a short route would be all trimmed ends
  const cut = trimStart(trimStart(pts, TRIM_M).reverse(), TRIM_M).reverse();
  if (cut.length < 2) return null;
  let eps = 4, out = simplify(cut, eps);
  while (out.length > MAX_OUT && eps < 200) out = simplify(cut, (eps *= 1.6));
  return {
    points: out.map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5]),
    meters, elevGain: elevationGain(pts), splits: splitsOf(pts, unitM),
    lat: Math.round(pts[0][0] * 10) / 10, lng: Math.round(pts[0][1] * 10) / 10, // general location only
    startLat: pts[0][0], startLng: pts[0][1], // used to work out sunrise and sunset, never stored
  };
}

const wholeSec = (v, max = 86400) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
// The run's own times, sent by the app: when it started and ended, and how long it took in all and while moving.
export function parseTrail(t) {
  if (!t || typeof t !== "object") return {};
  const now = Date.now(), ms = (v) => (Number.isFinite(v) && v > 9e11 && v < now + 864e5 ? Math.round(v) : null);
  const elapsed = wholeSec(t.elapsedSec), moving = wholeSec(t.movingSec);
  return { startedAt: ms(t.startedAt), endedAt: ms(t.endedAt), elapsedSec: elapsed, movingSec: moving != null && elapsed != null && moving > elapsed ? elapsed : moving };
}

// Saves the card for a set. Saving the same activity again updates it and keeps its collection number.
export function cardStatement(env, userId, setId, route, trail, variants) {
  return env.DB.prepare(
    `INSERT INTO set_routes (set_id, user_id, points, point_count, created_at, card_no, variants, started_at, ended_at, elapsed_sec, moving_sec, elev_gain, splits, lat_g, lng_g)
     VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(card_no), 0) + 1 FROM set_routes WHERE user_id = ?2), ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
     ON CONFLICT(set_id) DO UPDATE SET points = excluded.points, point_count = excluded.point_count, variants = excluded.variants,
       started_at = excluded.started_at, ended_at = excluded.ended_at, elapsed_sec = excluded.elapsed_sec, moving_sec = excluded.moving_sec,
       elev_gain = excluded.elev_gain, splits = excluded.splits, lat_g = excluded.lat_g, lng_g = excluded.lng_g`,
  ).bind(setId, userId, JSON.stringify(route.points), route.points.length, Date.now(), variants.join(","),
    trail.startedAt ?? null, trail.endedAt ?? null, trail.elapsedSec ?? null, trail.movingSec ?? null,
    route.elevGain, route.splits ? JSON.stringify(route.splits) : null, route.lat, route.lng);
}

const DIST_M = "CASE s.distance_unit WHEN 'mi' THEN s.distance * 1609.344 WHEN 'km' THEN s.distance * 1000 ELSE s.distance END";
const CARD_COLS = `r.set_id AS id, r.card_no, r.variants, r.custom_name, r.place, r.favorite, r.started_at, r.ended_at, r.elapsed_sec, r.moving_sec,
  r.elev_gain, r.splits, r.lat_g, r.lng_g, s.day, s.logged_at, s.duration_sec, s.distance, s.distance_unit, x.name, ${DIST_M} AS meters`;
const CARD_FROM = "FROM set_routes r JOIN sets s ON s.id = r.set_id JOIN exercises x ON x.id = s.exercise_id";

const thin = (ps, n) => { const st = Math.max(1, Math.ceil(ps.length / n)); return ps.filter((_, i) => i % st === 0 || i === ps.length - 1); };
function cardOut(r) {
  const moving = r.moving_sec ?? r.duration_sec;
  return {
    id: r.id, no: r.card_no, name: r.custom_name || r.name, activity: r.name, renamed: !!r.custom_name, place: r.place || "",
    day: r.day, loggedAt: r.logged_at, startedAt: r.started_at, endedAt: r.ended_at,
    elapsedSec: r.elapsed_sec ?? r.duration_sec, movingSec: moving, distance: r.distance, distanceUnit: r.distance_unit, meters: r.meters || 0,
    elevGainM: r.elev_gain, splits: r.splits ? JSON.parse(r.splits) : null, favorite: !!r.favorite,
    variants: r.variants ? r.variants.split(",") : [], milestone: enduranceLabel(r.meters || 0, r.name), lat: r.lat_g, lng: r.lng_g,
  };
}

// GET /api/sets/:id/route: one card with its whole (simplified) route
export async function getRoute(env, user, setId) {
  const r = await env.DB.prepare(`SELECT ${CARD_COLS}, r.points ${CARD_FROM} WHERE r.set_id = ? AND r.user_id = ?`).bind(setId, user.id).first();
  if (!r) return json({ error: "Not found." }, 404);
  const res = json({ card: { ...cardOut(r), points: JSON.parse(r.points) }, trimmedMeters: TRIM_M });
  res.headers.set("cache-control", "no-store");
  return res;
}

// PUT /api/sets/:id/route: rename the card, set its location label, or favorite it. The recorded stats never change.
export async function updateCard(env, user, setId, body) {
  const sets = [], args = [];
  const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  if ("name" in body) { sets.push("custom_name = ?"); args.push(text(body.name, 40) || null); }
  if ("place" in body) { sets.push("place = ?"); args.push(text(body.place, 40) || null); }
  if ("favorite" in body) { sets.push("favorite = ?"); args.push(body.favorite ? 1 : 0); }
  if (!sets.length) return json({ error: "Nothing to change." }, 400);
  const row = await env.DB.prepare(`UPDATE set_routes SET ${sets.join(", ")} WHERE set_id = ? AND user_id = ? RETURNING set_id`).bind(...args, setId, user.id).first();
  return row ? json({ ok: true }) : json({ error: "Not found." }, 404);
}

// DELETE /api/sets/:id/route: remove the card and keep the run.
export async function deleteRoute(env, user, setId) {
  await env.DB.prepare("DELETE FROM set_routes WHERE set_id = ? AND user_id = ?").bind(setId, user.id).run();
  return json({ ok: true });
}

const SORTS = {
  date: "s.day {d}, s.logged_at {d}, r.set_id {d}",
  distance: "meters {d}, r.set_id {d}",
  duration: "COALESCE(r.moving_sec, s.duration_sec) {d}, r.set_id {d}",
  pace: "CAST(COALESCE(r.moving_sec, s.duration_sec) AS REAL) / NULLIF(meters, 0) {d}, r.set_id {d}", // smaller is faster
};

// GET /api/routes: the Trail Atlas. ?days=1 for the days that have a card; otherwise a page of cards (sort, dir, variant, fav, day).
export async function listRoutes(env, user, url) {
  const q = url.searchParams;
  if (q.get("days")) {
    const { results } = await env.DB.prepare("SELECT DISTINCT s.day FROM set_routes r JOIN sets s ON s.id = r.set_id WHERE r.user_id = ?").bind(user.id).all();
    const res = json({ days: results.map((r) => r.day) });
    res.headers.set("cache-control", "no-store");
    return res;
  }
  if (q.get("map")) {
    // Everything the Atlas Map needs: each card's simplified route, newest first. Owner-only, never cached.
    const { results } = await env.DB.prepare(`SELECT s.id AS id, s.day AS day, r.card_no AS no, r.points AS points FROM set_routes r JOIN sets s ON s.id = r.set_id WHERE r.user_id = ? ORDER BY s.day DESC, s.id DESC LIMIT 400`).bind(user.id).all();
    const res = json({ routes: results.map((r) => ({ id: r.id, day: r.day, no: r.no, pts: thin(JSON.parse(r.points), 150) })) });
    res.headers.set("cache-control", "no-store");
    return res;
  }
  const limit = Math.min(30, Math.max(1, Number(q.get("limit")) || 24));
  const offset = Math.max(0, Math.min(100000, Number(q.get("offset")) || 0));
  const dir = q.get("dir") === "asc" ? "ASC" : "DESC";
  const order = (SORTS[q.get("sort")] || SORTS.date).replaceAll("{d}", dir);
  const where = ["r.user_id = ?"], args = [user.id];
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.get("day") || "")) { where.push("s.day = ?"); args.push(q.get("day")); }
  if (q.get("fav")) where.push("r.favorite = 1");
  if (["daybreak", "nightfall", "endurance"].includes(q.get("variant"))) { where.push("(',' || r.variants || ',') LIKE ?"); args.push(`%,${q.get("variant")},%`); }
  const [{ results }, count, totals] = await Promise.all([
    env.DB.prepare(`SELECT ${CARD_COLS}, r.points ${CARD_FROM} WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...args, limit, offset).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n ${CARD_FROM} WHERE ${where.join(" AND ")}`).bind(...args).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n, SUM(${DIST_M}) AS meters, SUM(COALESCE(r.moving_sec, s.duration_sec)) AS sec, SUM(r.favorite) AS favs ${CARD_FROM} WHERE r.user_id = ?`).bind(user.id).first(),
  ]);
  const cards = results.map((r) => ({ ...cardOut(r), pts: thin(JSON.parse(r.points), 70) }));
  const res = json({ cards, matching: count.n, hasMore: offset + cards.length < count.n,
    totals: { cards: totals.n, meters: totals.meters || 0, movingSec: totals.sec || 0, favorites: totals.favs || 0 } });
  res.headers.set("cache-control", "no-store");
  return res;
}

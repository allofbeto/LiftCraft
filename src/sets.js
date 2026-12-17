// Logged sets: one row each in the `sets` table.
//
// Sets used to be lines appended to a day's notes ("9:36:27 PM · 120 lb × 8"). convertNoteSets
// moves those lines into `sets` and leaves the rest of the note as the user's own text. It runs
// when the library loads, when an exercise opens, after every note save (an app tab opened before
// this change still appends lines), and from the cron trigger.

import { json } from "./util.js";
import { prepareRoute, cardStatement, parseTrail, variantsFor } from "./routes.js";

const UNITS = ["lb", "kg"];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/; // the lifter's local wall-clock time

export const setRow = (s) => ({
  id: s.id,
  day: s.day,
  loggedAt: s.logged_at, // local wall-clock "YYYY-MM-DDTHH:MM:SS", or null when unknown
  restSec: s.rest_sec ?? null, // rest taken before it, when a guided workout tracked it
  weight: s.weight,
  unit: s.unit,
  reps: s.reps,
  repsLeft: s.reps_left,
  repsRight: s.reps_right,
  durationSec: s.duration_sec, // cardio, or a hold
  distance: s.distance,
  distanceUnit: s.distance_unit,
  style: s.style || "", // "" | "hold" | "assisted"
  hasRoute: !!s.has_route, // a GPS route is stored (read it with GET /api/sets/:id/route)
  incline: s.incline ?? null, // treadmill grade, percent
  ...lapsOut(s.laps), // laps: [{ sec, distance }] and lapUnit, for a cardio run that took laps
});

function lapsOut(raw) {
  try {
    const d = raw ? JSON.parse(raw) : null;
    if (d?.l?.length) return { laps: d.l.map(([sec, distance]) => ({ sec, distance })), lapUnit: d.u };
  } catch { /* unreadable: no laps */ }
  return { laps: null, lapUnit: null };
}

const wholeReps = (v) => {
  const n = Number(v);
  return v !== "" && v != null && Number.isInteger(n) && n >= 0 && n <= 10000 ? n : null;
};

const DISTANCE_UNITS = ["mi", "m", "km"];
const MAX_DISTANCE = { mi: 1000, km: 1600, m: 1600000 }; // about 1,000 miles in each unit

// A cardio entry: durationSec (required) and, optionally, distance with distanceUnit.
function parseCardio(body) {
  const durationSec = Number(body.durationSec);
  if (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > 24 * 3600) return { error: "Enter how long it took." };
  const hasDistance = body.distance !== "" && body.distance != null;
  const distance = hasDistance ? Number(body.distance) : null;
  if (hasDistance && !DISTANCE_UNITS.includes(body.distanceUnit)) return { error: "Choose miles, meters or kilometers." };
  if (hasDistance && (!Number.isFinite(distance) || distance <= 0 || distance > MAX_DISTANCE[body.distanceUnit])) return { error: "Enter a valid distance." };
  const extra = {};
  // Treadmill incline and the laps taken are optional and only change when the app sends them.
  if ("incline" in body) {
    extra.inclineSet = true;
    if (body.incline === "" || body.incline == null) extra.incline = null;
    else {
      const n = Number(body.incline);
      if (!Number.isFinite(n) || n < 0 || n > 40) return { error: "Enter an incline from 0 to 40." };
      extra.incline = Math.round(n * 10) / 10;
    }
  }
  if ("laps" in body) {
    extra.lapsSet = true;
    const raw = Array.isArray(body.laps) ? body.laps : [];
    if (raw.length > 300) return { error: "That's too many laps." };
    const unit = DISTANCE_UNITS.includes(body.lapUnit) ? body.lapUnit : null;
    const l = [];
    for (const x of raw) {
      const sec = Math.round(Number(x?.sec) * 10) / 10;
      if (!Number.isFinite(sec) || sec < 0 || sec > 24 * 3600) return { error: "Enter valid lap times." };
      let d = null;
      if (x.distance !== "" && x.distance != null) {
        d = Number(x.distance);
        if (!unit || !Number.isFinite(d) || d <= 0 || d > MAX_DISTANCE[unit]) return { error: "Enter a valid lap distance." };
      }
      l.push([sec, d]);
    }
    extra.laps = l.length ? JSON.stringify({ u: unit || "mi", l }) : null;
  }
  return { durationSec, distance, distanceUnit: hasDistance ? body.distanceUnit : null, ...extra };
}

const STYLES = ["", "hold", "assisted"];
const MAX_HOLD_SEC = 3600;

// Validates a set from the app. Split sets send repsLeft and repsRight instead of reps;
// cardio sends durationSec (and maybe a distance) instead of weight and reps; a hold sends
// style "hold" with durationSec and maybe an added weight; an assisted set sends style
// "assisted", and its weight is the help.
export function parseSetBody(body, { needDay = true } = {}) {
  const style = body.style || "";
  if (!STYLES.includes(style)) return { error: "Unknown kind of set." };
  if (body.durationSec != null && style !== "hold") {
    const c = parseCardio(body);
    if (c.error) return c;
    if (needDay && !DAY_RE.test(body.day || "")) return { error: "Enter a valid day." };
    const loggedAt = body.loggedAt == null ? null : String(body.loggedAt);
    if (loggedAt !== null && (!TIME_RE.test(loggedAt) || (body.day && !loggedAt.startsWith(body.day)))) return { error: "Enter a valid time." };
    return { style: "", weight: null, unit: "lb", reps: null, repsLeft: null, repsRight: null, ...c, day: body.day, loggedAt };
  }
  const weight = body.weight === "" || body.weight == null ? null : Number(body.weight);
  if (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > 100000)) return { error: "Enter a valid weight." };
  if (!UNITS.includes(body.unit)) return { error: "Choose lb or kg." };
  if (needDay && !DAY_RE.test(body.day || "")) return { error: "Enter a valid day." };
  const loggedAt = body.loggedAt == null ? null : String(body.loggedAt);
  if (loggedAt !== null && (!TIME_RE.test(loggedAt) || (body.day && !loggedAt.startsWith(body.day)))) {
    return { error: "Enter a valid time." };
  }
  const base = { style, weight, unit: body.unit, distance: null, distanceUnit: null, day: body.day, loggedAt };
  if (style === "hold") {
    const durationSec = Number(body.durationSec);
    if (!Number.isInteger(durationSec) || durationSec < 1 || durationSec > MAX_HOLD_SEC) return { error: "Enter how long you held it, up to an hour." };
    return { ...base, durationSec, reps: null, repsLeft: null, repsRight: null };
  }
  if (style === "assisted" && weight === null) return { error: "Enter the help weight, or 0 for none." };
  const split = body.repsLeft != null || body.repsRight != null;
  const reps = split ? null : wholeReps(body.reps);
  const repsLeft = split ? wholeReps(body.repsLeft) : null;
  const repsRight = split ? wholeReps(body.repsRight) : null;
  if (split ? repsLeft === null || repsRight === null : reps === null) {
    return { error: split ? "Enter whole numbers for left and right reps." : "Enter the number of reps." };
  }
  return { ...base, reps, repsLeft, repsRight, durationSec: null };
}

/* ---------- moving set lines out of notes ---------- */

// Lines the app wrote: "9:36:27 PM · 120 lb × L 12 / R 12", "12:03 PM · 120 lb × 12", "Bodyweight × 10".
// Only the app's "×" counts, so a note someone types ("felt good, 3 x 10 next time") is left alone.
// Also hand-edited lines: "80 lb × 10.10" (10 each side) and a comment or emoji after the reps
// ("95 lb × 10 (my shoulder locked)", "130 lb × 7😖"), which is kept in the day's notes.
const SET_LINE = /^(?:(.*?)·\s*)?(?:(\d+(?:\.\d+)?)\s*(lb|kg)|bodyweight)\s*×\s*(?:l\s*(\d+)\s*\/\s*r\s*(\d+)|(\d+)\.(\d+)|(\d+))(?![\d.])\s*(.*)$/i;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i;

export function parseNoteSetLine(line, day) {
  const m = SET_LINE.exec(line.trim());
  if (!m) return null;
  const [, prefix, weight, unit, l, r, dotL, dotR, reps, extra] = m;
  const left = l ?? dotL;
  const right = r ?? dotR;
  let loggedAt = null;
  const t = CLOCK.exec((prefix || "").trim());
  if (t) {
    let h = Number(t[1]) % 12;
    if (t[4].toLowerCase() === "p") h += 12;
    const pad = (n) => String(n).padStart(2, "0");
    loggedAt = `${day}T${pad(h)}:${t[2]}:${pad(Number(t[3] || 0))}`;
  }
  const split = left !== undefined;
  return {
    weight: weight === undefined ? null : Number(weight),
    unit: (unit || "lb").toLowerCase(),
    reps: split ? null : Number(reps),
    repsLeft: split ? Number(left) : null,
    repsRight: split ? Number(right) : null,
    loggedAt,
    clock: t ? `${Number(t[1])}:${t[2]} ${t[4].toUpperCase()}M` : null,
    comment: extra.trim().replace(/^\((.*)\)$/, "$1").trim(),
  };
}

// A comment that was written after a set, as a line for the day's notes. No "×", so the note
// isn't mistaken for set lines again. "6:49 AM set: my shoulder locked", "95 lb set: 😖".
const commentLine = (s) => `${s.clock || (s.weight === null ? "Bodyweight" : `${s.weight} ${s.unit}`)} set: ${s.comment}`;

const MAYBE_SETS = "note LIKE '%×%'";

export async function convertNoteSets(env, { userId = null, exerciseId = null, limit = 500 } = {}) {
  const where = [MAYBE_SETS];
  const args = [];
  if (userId != null) where.push("user_id = ?"), args.push(userId);
  if (exerciseId != null) where.push("exercise_id = ?"), args.push(exerciseId);
  const { results } = await env.DB.prepare(
    `SELECT exercise_id, user_id, day, note FROM day_notes WHERE ${where.join(" AND ")} LIMIT ${Number(limit)}`,
  )
    .bind(...args)
    .all();

  let moved = 0;
  for (const row of results) {
    const keep = [];
    const sets = [];
    for (const line of row.note.split("\n")) {
      const s = parseNoteSetLine(line, row.day);
      if (!s) keep.push(line);
      else {
        sets.push(s);
        if (s.comment) keep.push(commentLine(s)); // where the set line was
      }
    }
    if (!sets.length) continue;
    const rest = keep.join("\n").trim();
    const now = Date.now();
    // One transaction per note. Each insert only happens while the note is unchanged, and skips a
    // set that's already stored (an old app tab re-saving lines that were moved before).
    const unchanged = "EXISTS (SELECT 1 FROM day_notes WHERE exercise_id = ?1 AND day = ?2 AND note = ?3)";
    const stmts = sets.map((s) =>
      env.DB.prepare(
        `INSERT INTO sets (user_id, exercise_id, day, logged_at, weight, unit, reps, reps_left, reps_right, created_at)
         SELECT ?4, ?1, ?2, ?5, ?6, ?7, ?8, ?9, ?10, ?11
         WHERE ${unchanged} AND NOT EXISTS (
           SELECT 1 FROM sets WHERE exercise_id = ?1 AND day = ?2 AND logged_at IS ?5 AND weight IS ?6 AND unit = ?7
             AND reps IS ?8 AND reps_left IS ?9 AND reps_right IS ?10 AND created_at < ?11)`,
      ).bind(row.exercise_id, row.day, row.note, row.user_id, s.loggedAt, s.weight, s.unit, s.reps, s.repsLeft, s.repsRight, now),
    );
    stmts.push(
      rest
        ? env.DB.prepare("UPDATE day_notes SET note = ?4 WHERE exercise_id = ?1 AND day = ?2 AND note = ?3")
            .bind(row.exercise_id, row.day, row.note, rest)
        : env.DB.prepare("DELETE FROM day_notes WHERE exercise_id = ?1 AND day = ?2 AND note = ?3")
            .bind(row.exercise_id, row.day, row.note),
    );
    await env.DB.batch(stmts);
    moved += sets.length;
  }
  return moved;
}

/* ---------- routes ---------- */

// POST /api/exercises/:id/sets
export async function createSet(env, user, exerciseId, body) {
  const v = parseSetBody(body);
  if (v.error) return json({ error: v.error }, 400);
  // Only worth keeping if it's a believable rest: a whole number of seconds, under a day.
  const restSec = Number.isInteger(body.restSec) && body.restSec >= 0 && body.restSec < 86400 ? body.restSec : null;
  const row = await env.DB.prepare(
    `INSERT INTO sets (user_id, exercise_id, day, logged_at, weight, unit, reps, reps_left, reps_right,
                       duration_sec, distance, distance_unit, style, created_at, rest_sec, incline, laps)
     SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM exercises WHERE id = ? AND user_id = ? RETURNING *`,
  )
    .bind(user.id, v.day, v.loggedAt, v.weight, v.unit, v.reps, v.repsLeft, v.repsRight,
      v.durationSec, v.distance, v.distanceUnit, v.style, Date.now(), restSec, v.incline ?? null, v.laps ?? null, exerciseId, user.id)
    .first();
  if (!row) return json({ error: "Not found." }, 404);
  // A GPS-tracked activity came with its route: it becomes a Trail Card, kept for its owner only. A bad route never fails the set.
  const ex = body.route != null && v.distance != null ? await env.DB.prepare("SELECT name FROM exercises WHERE id = ? AND user_id = ?").bind(exerciseId, user.id).first() : null;
  if (ex) {
    const route = prepareRoute(body.route, { unitM: v.distanceUnit === "mi" ? 1609.344 : 1000, name: ex.name });
    if (route) {
      const trail = parseTrail(body.trail);
      const variants = variantsFor({ startedAt: trail.startedAt, lat: route.startLat, lng: route.startLng, meters: route.meters, name: ex.name });
      await cardStatement(env, user.id, row.id, route, trail, variants).run();
      row.has_route = 1;
    }
  }
  return json({ set: setRow(row) }, 201);
}

// PUT /api/sets/:id: change weight, unit and reps, or time and distance. The day, time and
// style stay as logged.
export async function updateSet(env, user, id, body) {
  const old = await env.DB.prepare("SELECT style FROM sets WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!old) return json({ error: "Not found." }, 404);
  const v = parseSetBody({ ...body, style: old.style }, { needDay: false });
  if (v.error) return json({ error: v.error }, 400);
  const row = await env.DB.prepare(
    `UPDATE sets SET weight = ?, unit = ?, reps = ?, reps_left = ?, reps_right = ?,
                     duration_sec = ?, distance = ?, distance_unit = ?, updated_at = ?,
                     incline = CASE WHEN ? THEN ? ELSE incline END, laps = CASE WHEN ? THEN ? ELSE laps END
     WHERE id = ? AND user_id = ? RETURNING *`,
  )
    .bind(v.weight, v.unit, v.reps, v.repsLeft, v.repsRight, v.durationSec, v.distance, v.distanceUnit, Date.now(),
      v.inclineSet ? 1 : 0, v.incline ?? null, v.lapsSet ? 1 : 0, v.laps ?? null, id, user.id)
    .first();
  if (!row) return json({ error: "Not found." }, 404);
  row.has_route = (await env.DB.prepare("SELECT 1 AS x FROM set_routes WHERE set_id = ?").bind(id).first()) ? 1 : 0;
  return json({ set: setRow(row) });
}

// DELETE /api/sets/:id
export async function deleteSet(env, user, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM set_routes WHERE set_id = ? AND user_id = ?").bind(id, user.id),
    env.DB.prepare("DELETE FROM sets WHERE id = ? AND user_id = ?").bind(id, user.id),
  ]);
  return json({ ok: true });
}

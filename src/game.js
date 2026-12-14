// The daily game: quests, XP, levels and the streak, all worked out from what people log.
//
// Nothing here is stored as points. XP is recalculated from sets, meals, water and brain breaks on
// each request, so deleting a set takes its XP back and nothing can be farmed past the daily limits.
// Everyone starts at Level 1 on the day they first open the game (users.game_start).
//
// Streak rule: with an AI Coach plan, planned rest days keep the streak by themselves and training
// days need a workout. Without a plan there are no planned rest days to go by, so any finished
// daily quest keeps it.

import { json } from "./util.js";
import CATALOG from "./exercise-catalog.json";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const LB_PER_KG = 2.20462;
const CARDIO_QUEST_SEC = 600; // Spark's quest: 10 minutes

/* ---------- levels ---------- */

// XP from one level to the next: a little more each time, never more than a few days' play,
// so levels keep coming however long someone sticks with it.
export const levelNeed = (level) => Math.min(100 + 25 * (level - 1), 400);

const TITLES = ["Spark Rookie", "Torch Trainee", "Ember Athlete", "Sizzle Regular", "Blaze Warrior", "Inferno Champion", "Inferno Legend"];
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
// A new title every 10 levels; after the last one it keeps counting (Inferno Legend II, III...).
export function levelTitle(level) {
  const tier = Math.floor((level - 1) / 10);
  if (tier < TITLES.length) return TITLES[tier];
  const n = tier - TITLES.length + 2;
  return `${TITLES.at(-1)} ${ROMAN[n] || n}`;
}

export function levelFromXp(xp) {
  let level = 1;
  let left = xp;
  while (left >= levelNeed(level)) {
    left -= levelNeed(level);
    level++;
  }
  return { level, into: left, need: levelNeed(level), title: levelTitle(level) };
}

/* ---------- dates ---------- */

const toDate = (day) => new Date(`${day}T00:00:00Z`);
const toDay = (d) => d.toISOString().slice(0, 10);
const addDays = (day, n) => {
  const d = toDate(day);
  d.setUTCDate(d.getUTCDate() + n);
  return toDay(d);
};
const weekday = (day) => toDate(day).getUTCDay();
const dayNumber = (day) => Math.floor(toDate(day) / 864e5);

/* ---------- injuries ---------- */

// Where it can hurt, and which muscles that keeps out of a workout. Training around an injury:
// a hurt wrist still lets someone run or do legs, a hurt hamstring still lets them press. "cardio"
// says whether it also rules out running, rowing and the rest. "limit" is the matching AI Coach limit.
const AREAS = {
  neck: { label: "neck", muscles: ["Neck", "Traps"] },
  shoulder: { label: "shoulder", muscles: ["Shoulders", "Chest", "Triceps", "Lats", "Traps"], limit: "shoulders" },
  elbow: { label: "elbow", muscles: ["Biceps", "Triceps", "Forearms"], limit: "wrists" },
  wrist: { label: "wrist", muscles: ["Forearms", "Biceps", "Triceps", "Chest", "Shoulders", "Lats", "Middle Back", "Traps"], limit: "wrists" },
  chest: { label: "chest", muscles: ["Chest", "Triceps"] },
  upperback: { label: "upper back", muscles: ["Middle Back", "Lats", "Traps"] },
  lowerback: { label: "lower back", muscles: ["Lower Back", "Middle Back", "Glutes", "Hamstrings"], limit: "back" },
  core: { label: "core", muscles: ["Abdominals", "Lower Back"] },
  hip: { label: "hip", muscles: ["Glutes", "Abductors", "Adductors", "Hamstrings", "Quadriceps"], limit: "hips", cardio: true },
  thigh: { label: "thigh", muscles: ["Quadriceps", "Adductors"], cardio: true },
  hamstring: { label: "hamstring", muscles: ["Hamstrings", "Glutes", "Lower Back"], cardio: true },
  knee: { label: "knee", muscles: ["Quadriceps", "Hamstrings", "Calves"], limit: "knees", cardio: true },
  calf: { label: "calf", muscles: ["Calves"], cardio: true },
  other: { label: "body", muscles: [...new Set(CATALOG.map((x) => x.muscle))], cardio: true },
};
const CATALOG_BY_ID = new Map(CATALOG.map((x) => [x.id, x]));
const ALL_MUSCLES = new Map([...new Set(CATALOG.flatMap((x) => [x.muscle, ...(x.also || [])]))].map((m) => [m.toLowerCase(), m]));
const parseAreas = (s) => String(s || "").split(",").filter((a) => a in AREAS);

// The injuries open on a day: from the day they started until the day they healed.
const injuriesOn = (log, day) => log.injuries.filter((i) => i.start <= day && (!i.healed || i.healed > day));

// Which of someone's exercises these areas rule out: anything working a muscle on the list (the main
// one or a helper), and cardio when a leg or hip is hurt.
function avoidFor(log, areas) {
  const bad = new Set(areas.flatMap((a) => AREAS[a].muscles));
  const noCardio = areas.some((a) => AREAS[a].cardio);
  const ids = new Set();
  for (const x of log.exercises) {
    if (x.kind === "cardio") { if (noCardio) ids.add(x.id); continue; }
    const c = CATALOG_BY_ID.get(x.catalog_id);
    const muscles = c ? [c.muscle, ...(c.also || [])] : String(x.muscle || "").split(/[,/]/).map((m) => ALL_MUSCLES.get(m.trim().toLowerCase())).filter(Boolean);
    if (muscles.some((m) => bad.has(m))) ids.add(x.id);
  }
  return ids;
}

// What's hurting on a day, or null.
function injuryAt(log, day) {
  const open = injuriesOn(log, day);
  if (!open.length) return null;
  const areas = [...new Set(open.flatMap((i) => i.areas))];
  return { areas, avoid: avoidFor(log, areas), cardio: areas.some((a) => AREAS[a].cardio), checked: open.every((i) => i.checked === day), labels: areas.map((a) => AREAS[a].label) };
}

// The AI Coach limits that go with what hurts now, so a new plan works around it too.
export async function injuryLimits(env, userId) {
  const { results } = await env.DB.prepare("SELECT areas FROM injuries WHERE user_id = ? AND healed_day IS NULL").bind(userId).all();
  return [...new Set(results.flatMap((r) => parseAreas(r.areas).map((a) => AREAS[a].limit).filter(Boolean)))];
}

/* ---------- loading what was logged ---------- */

async function loadLog(env, userId) {
  const q = (sql) => env.DB.prepare(sql).bind(userId);
  const [sets, meals, water, puzzles, goals, plans, user, swaps, rests, hurts] = await env.DB.batch([
    q(`SELECT s.day, s.exercise_id AS ex, s.weight, s.unit, COALESCE(s.reps, MIN(s.reps_left, s.reps_right)) AS reps,
              s.duration_sec AS sec, s.style, x.kind FROM sets s JOIN exercises x ON x.id = s.exercise_id
       WHERE s.user_id = ? ORDER BY s.day, s.id`),
    q("SELECT day, COUNT(DISTINCT meal) AS slots, SUM(protein) AS protein FROM meal_items WHERE user_id = ? GROUP BY day"),
    q("SELECT day, glasses FROM water_logs WHERE user_id = ?"),
    q("SELECT day, COUNT(*) AS n FROM puzzle_solves WHERE user_id = ? GROUP BY day"),
    q("SELECT protein FROM user_goals WHERE user_id = ?"),
    q("SELECT status, answers, plan, started_at, ended_at FROM coach_plans WHERE user_id = ? AND status IN ('active', 'ended') AND started_at IS NOT NULL ORDER BY started_at"),
    q("SELECT game_start, water_goal, level_seen FROM users WHERE id = ?"),
    q("SELECT day, reason, mode, plan_weekday AS wd, seed FROM quest_swaps WHERE user_id = ?"),
    q("SELECT day FROM rest_days WHERE user_id = ?"),
    q("SELECT areas, started_day, healed_day, checked_day FROM injuries WHERE user_id = ?"),
  ]);
  const injuries = hurts.results.map((r) => ({ areas: parseAreas(r.areas), start: r.started_day, healed: r.healed_day, checked: r.checked_day }));
  const exercises = injuries.length
    ? (await env.DB.prepare("SELECT id, kind, muscle, catalog_id FROM exercises WHERE user_id = ?").bind(userId).all()).results
    : [];
  return {
    sets: sets.results,
    meals: new Map(meals.results.map((r) => [r.day, r])),
    water: new Map(water.results.map((r) => [r.day, r.glasses])),
    puzzles: new Map(puzzles.results.map((r) => [r.day, r.n])),
    injuries, exercises,
    swaps: new Map(swaps.results.map((r) => [r.day, r])), // days the workout quest was shuffled, and how
    rest: new Set(rests.results.map((r) => r.day)), // days a rest day was spent on: they count
    protein: goals.results[0]?.protein || 0,
    plans: plans.results.map((r) => ({
      ...JSON.parse(r.plan),
      answers: JSON.parse(r.answers),
      from: toDay(new Date(r.started_at)),
      to: r.ended_at ? toDay(new Date(r.ended_at)) : null,
    })),
    user: user.results[0],
  };
}

// Per-day facts: sets, PRs, cardio minutes, the exercises trained.
function dayFacts(log) {
  const days = new Map();
  const best = new Map(); // heaviest set so far per exercise, in lb
  const get = (day) => {
    if (!days.has(day)) days.set(day, { sets: 0, any: 0, cardioSec: 0, prs: new Set(), exercises: new Set(), setsBy: new Map(), dayBest: new Map() });
    return days.get(day);
  };
  for (const s of log.sets) {
    const f = get(s.day);
    f.any++;
    f.exercises.add(s.ex);
    f.setsBy.set(s.ex, (f.setsBy.get(s.ex) || 0) + 1);
    if (s.kind === "cardio") f.cardioSec += s.sec || 0;
    else f.sets++;
    if (s.weight != null && s.kind !== "cardio" && !s.style) {
      const lb = s.unit === "kg" ? s.weight * LB_PER_KG : s.weight;
      f.dayBest.set(s.ex, Math.max(f.dayBest.get(s.ex) ?? 0, lb));
    }
  }
  // A PR beats every earlier day's heaviest set (the very first time doesn't count).
  for (const day of [...days.keys()].sort()) {
    const f = days.get(day);
    for (const [ex, lb] of f.dayBest) {
      const before = best.get(ex);
      if (before != null && lb > before + 0.01) f.prs.add(ex);
      best.set(ex, Math.max(before ?? 0, lb));
    }
  }
  return days;
}

/* ---------- quests ---------- */

const planOn = (log, day) => log.plans.findLast((p) => p.from <= day && (!p.to || p.to > day)) || null;

// The day's three quests, with progress. Picked from the plan (training or rest day) and what this
// person actually uses, rotating day to day so it doesn't get stale.
function questsFor(day, log, facts) {
  const f = facts.get(day);
  const plan = planOn(log, day);
  const planDay = plan?.days.find((d) => d.weekday === weekday(day)) || null;
  const meals = log.meals.get(day);
  const eatingCare = log.plans.at(-1)?.answers?.care?.includes("eating");
  const since = addDays(day, -30);
  const doesCardio = log.sets.some((s) => s.kind === "cardio" && s.day >= since && s.day <= day);
  const goal = log.user?.water_goal || 8;

  const q = (id, who, title, progress, target, extra = {}) => ({ id, who, title, progress: Math.min(progress, target), goal: target, done: progress >= target, ...extra });
  const swap = log.swaps.get(day) || null;
  const swapped = !!swap;
  const hurt = injuryAt(log, day);
  // A planned workout with what's hurting taken out. Nothing left: no workout quest that day.
  const planQuest = (d) => {
    const all = d.exercises.map((e) => e.exerciseId);
    const list = hurt ? d.exercises.filter((e) => !hurt.avoid.has(e.exerciseId)) : d.exercises;
    if (!list.length) return null;
    // An exercise is finished when every planned set is logged. One finished exercise is enough for the workout to count:
    // people get hurt mid-workout, or have a bad day, and still showed up.
    const finished = list.filter((e) => (f?.setsBy.get(e.exerciseId) || 0) >= (e.sets || 1));
    const next = list.find((e) => !finished.includes(e));
    return q("plan", "torch", `Finish ${d.name}${list.length < all.length ? " (adjusted)" : ""}`, finished.length, list.length, { unit: "exercises", done: finished.length >= 1, next: next?.exerciseId ?? null });
  };
  let training = null;
  let shownDay = planDay;
  if (swap) {
    // Shuffled. Hurt: nothing fitness-related. Another day of the plan: that day's workout instead.
    // A surprise: handled below, with the other quests.
    const other = swap.mode === "day" ? plan?.days.find((d) => d.weekday === swap.wd) : null;
    training = other ? planQuest(other) : null;
    shownDay = training ? other : null;
  } else if (planDay) {
    training = planQuest(planDay);
  } else if (!plan && !hurt) {
    training = q("workout", "torch", "Log a workout", f?.sets || 0, 3, { unit: "sets" });
  }
  const injured = swap?.reason === "injury" || !!hurt?.cardio;
  const pool = [
    log.protein > 0 && !eatingCare
      ? q("protein", "sizzle", "Hit your protein", Math.round(meals?.protein || 0), Math.round(log.protein), { unit: "g" })
      : q("meals", "sizzle", "Log 3 meals", meals?.slots || 0, 3, { unit: "meals" }),
    q("water", "sizzle", "Drink your water", log.water.get(day) || 0, goal, { unit: "glasses" }),
    q("mind", "ember", "Solve a brain break", log.puzzles.get(day) || 0, 1, { unit: "puzzle" }),
    ...(doesCardio && !injured ? [q("move", "spark", "10 minutes of cardio", Math.floor((f?.cardioSec || 0) / 60), 10, { unit: "min" })] : []),
  ];
  let first = null;
  if (swap?.mode === "random") {
    // A surprise: one quest picked at random stands in for the workout.
    const extras = [
      q("water", "sizzle", `Drink ${goal + 2} glasses`, log.water.get(day) || 0, goal + 2, { unit: "glasses" }),
      q("mind", "ember", "Solve 2 brain breaks", log.puzzles.get(day) || 0, 2, { unit: "puzzles" }),
      ...(doesCardio ? [] : [q("move", "spark", "10 minutes of cardio", Math.floor((f?.cardioSec || 0) / 60), 10, { unit: "min" })]),
    ];
    const bag = [...pool, ...extras];
    first = bag[swap.seed % bag.length];
  }
  const rest = first ? pool.filter((x) => x.id !== first.id) : pool;
  const take = first || training ? 2 : 3;
  const start = dayNumber(day) % rest.length;
  const picked = Array.from({ length: Math.min(take, rest.length) }, (_, i) => rest[(start + i) % rest.length]);
  const quests = [...(training ? [training] : []), ...(first ? [first] : []), ...picked];
  return {
    quests, plan: !!plan, restDay: !!plan && !planDay && !swap, planDay: shownDay?.name || null, swapped, hurt: !!hurt,
    swap: swap ? { reason: swap.reason, mode: swap.mode } : null,
    canSwap: !swap && !!training && !training.done,
  };
}

/* ---------- streak ---------- */

function dayCounts(day, log, facts) {
  if (log.rest.has(day)) return true; // a rest day keeps the streak
  if (injuriesOn(log, day).length) return true; // so does healing: nobody is punished for an injury
  const plan = planOn(log, day);
  const trained = (facts.get(day)?.any || 0) > 0;
  if (plan && !log.swaps.has(day)) return trained || !plan.days.some((d) => d.weekday === weekday(day)); // planned rest days count
  return trained || questsFor(day, log, facts).quests.some((q) => q.done);
}

// Consecutive counting days ending today, or yesterday while today isn't done yet.
function streakAt(day, log, facts, today) {
  let d = day;
  if (d === today && !dayCounts(d, log, facts)) d = addDays(d, -1);
  let n = 0;
  while (n < 3650 && dayCounts(d, log, facts)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

/* ---------- XP ---------- */

function dayXp(day, log, facts, streak) {
  const f = facts.get(day);
  const meals = log.meals.get(day);
  const { quests } = questsFor(day, log, facts);
  const lines = [];
  const add = (label, xp) => xp > 0 && lines.push({ label, xp });
  if ((f?.sets || 0) >= 3) add("Workout logged", 30);
  add(`${Math.min(f?.sets || 0, 20)} sets`, 2 * Math.min(f?.sets || 0, 20));
  add(f?.prs.size === 1 ? "New PR" : `${Math.min(f?.prs.size || 0, 3)} new PRs`, 50 * Math.min(f?.prs.size || 0, 3));
  if (quests.some((q) => q.id === "plan" && q.done)) add("Planned session finished", 40);
  add(`${Math.min(meals?.slots || 0, 4)} meal${(meals?.slots || 0) === 1 ? "" : "s"} logged`, 10 * Math.min(meals?.slots || 0, 4));
  if (log.protein > 0 && (meals?.protein || 0) >= log.protein) add("Protein target hit", 30);
  if ((log.water.get(day) || 0) >= (log.user?.water_goal || 8)) add("Water goal", 20);
  if ((f?.cardioSec || 0) >= CARDIO_QUEST_SEC) add("Cardio", 30);
  add(`${Math.min(log.puzzles.get(day) || 0, 2)} brain break${(log.puzzles.get(day) || 0) === 1 ? "" : "s"}`, 20 * Math.min(log.puzzles.get(day) || 0, 2));
  if (quests.length && quests.every((q) => q.done)) add("All daily quests", 50);
  if (streak > 0 && dayCounts(day, log, facts)) add(`${streak}-day streak`, Math.min(5 * streak, 50));
  return { xp: lines.reduce((s, l) => s + l.xp, 0), lines };
}

/* ---------- lifetime stats, for trophies ---------- */

// Totals across everything logged: workout days, PRs, the best streak, level, cardio minutes,
// days with every quest done, brain breaks and water goals hit.
export async function gameStats(env, userId, today) {
  const log = await loadLog(env, userId);
  const facts = dayFacts(log);
  const start = log.user.game_start || today;
  let xp = 0;
  let questDays = 0;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    xp += dayXp(d, log, facts, streakAt(d, log, facts, today)).xp;
    const { quests } = questsFor(d, log, facts);
    if (quests.length && quests.every((q) => q.done)) questDays++;
  }
  // Best run of counting days, from the first thing ever logged.
  const first = [log.sets[0]?.day, ...log.meals.keys(), ...log.water.keys(), ...log.puzzles.keys()].filter(Boolean).sort()[0] || today;
  let best = 0;
  let run = 0;
  for (let d = first < addDays(today, -1100) ? addDays(today, -1100) : first; d <= today; d = addDays(d, 1)) {
    run = dayCounts(d, log, facts) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let workoutDays = 0;
  let prs = 0;
  let cardioSec = 0;
  for (const f of facts.values()) {
    if (f.any) workoutDays++;
    prs += f.prs.size;
    cardioSec += f.cardioSec;
  }
  const goal = log.user.water_goal || 8;
  return {
    workoutDays, prs, bestStreak: best, streak: streakAt(today, log, facts, today), level: levelFromXp(xp).level, xp,
    cardioMin: Math.round(cardioSec / 60), questDays,
    puzzles: [...log.puzzles.values()].reduce((a, b) => a + b, 0),
    waterDays: [...log.water.values()].filter((g) => g >= goal).length,
  };
}

/* ---------- one month's stats, for the monthly badges ---------- */

// The same measures as gameStats, but only for days inside one calendar month ("2026-12"), so the
// badges start from nothing every month. A month still under way counts up to today. Streaks are
// the best run inside the month, and "levels" are the levels gained during it.
export async function monthStats(env, userId, today, month) {
  const log = await loadLog(env, userId);
  const facts = dayFacts(log);
  const first = `${month}-01`;
  const end = toDay(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0))); // last day of the month
  const last = end < today ? end : today;
  const start = log.user.game_start || today;
  let xpBefore = 0;
  let xp = 0;
  let questDays = 0;
  for (let d = start; d <= last; d = addDays(d, 1)) {
    const x = dayXp(d, log, facts, streakAt(d, log, facts, today)).xp;
    xp += x;
    if (d < first) xpBefore += x;
    else {
      const { quests } = questsFor(d, log, facts);
      if (quests.length && quests.every((q) => q.done)) questDays++;
    }
  }
  let best = 0;
  let run = 0;
  for (let d = first; d <= last; d = addDays(d, 1)) {
    run = dayCounts(d, log, facts) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let workoutDays = 0;
  let prs = 0;
  let cardioSec = 0;
  for (const [day, f] of facts) {
    if (day < first || day > last) continue;
    if (f.any) workoutDays++;
    prs += f.prs.size;
    cardioSec += f.cardioSec;
  }
  const inMonth = (day) => day >= first && day <= last;
  const goal = log.user.water_goal || 8;
  return {
    workoutDays, prs, bestStreak: best, levelUps: levelFromXp(xp).level - levelFromXp(xpBefore).level,
    cardioMin: Math.round(cardioSec / 60), questDays,
    puzzles: [...log.puzzles].reduce((n, [day, c]) => n + (inMonth(day) ? c : 0), 0),
    waterDays: [...log.water].filter(([day, g]) => inMonth(day) && g >= goal).length,
    range: [first, last],
  };
}

/* ---------- routes ---------- */

const validDay = (d) => DAY_RE.test(d || "");

const REST_MAX = 3; // rest days that can be held at once
const REST_BACK = 7; // how far back one can be spent

// A brain break, a logged meal or a finished guided workout on that day.
async function doneAThing(env, userId, day) {
  const r = await env.DB.prepare(
    `SELECT (SELECT 1 FROM meal_items WHERE user_id = ?1 AND day = ?2 LIMIT 1) AS m,
            (SELECT 1 FROM puzzle_solves WHERE user_id = ?1 AND day = ?2 LIMIT 1) AS b,
            (SELECT 1 FROM feed WHERE user_id = ?1 AND kind = 'workout' AND json_extract(data, '$.day') = ?2 LIMIT 1) AS g`,
  ).bind(userId, day).first();
  return !!(r.m || r.b || r.g);
}

// GET /api/game?day=YYYY-MM-DD (the app's local today), POST /api/game/seen,
// GET|PUT /api/water, POST /api/puzzles
export async function handleGame(request, env, user, url, { resource, sub, method, body }) {
  if (resource === "water") {
    const day = method === "GET" ? url.searchParams.get("day") : body.day;
    if (!validDay(day)) return json({ error: "Enter a valid day." }, 400);
    if (method === "PUT") {
      const glasses = Number(body.glasses);
      if (!Number.isInteger(glasses) || glasses < 0 || glasses > 40) return json({ error: "Enter a number of glasses." }, 400);
      await env.DB.prepare(
        `INSERT INTO water_logs (user_id, day, glasses) VALUES (?, ?, ?)
         ON CONFLICT(user_id, day) DO UPDATE SET glasses = excluded.glasses`,
      ).bind(user.id, day, glasses).run();
    }
    const [w, u] = await env.DB.batch([
      env.DB.prepare("SELECT glasses FROM water_logs WHERE user_id = ? AND day = ?").bind(user.id, day),
      env.DB.prepare("SELECT water_goal FROM users WHERE id = ?").bind(user.id),
    ]);
    return json({ day, glasses: w.results[0]?.glasses || 0, goal: u.results[0]?.water_goal || 8 });
  }

  // The brain breaks of one day, oldest first (the day sheet on Home lists them).
  if (resource === "puzzles" && method === "GET") {
    const day = url.searchParams.get("day");
    if (!validDay(day)) return json({ error: "Enter a valid day." }, 400);
    const { results } = await env.DB.prepare(
      "SELECT size, seconds, mistakes FROM puzzle_solves WHERE user_id = ? AND day = ? ORDER BY created_at, id",
    ).bind(user.id, day).all();
    return json({ day, solves: results });
  }

  if (resource === "puzzles" && method === "POST") {
    const size = Number(body.size);
    const seconds = Math.round(Number(body.seconds));
    // size: a sudoku's side (4, 6, 9), a memory board's card count (12, 16), or a Brain Academy game's
    // code (103 Heat Merge, 107 Word Scramble; named in admin-usage.js).
    if (!validDay(body.day) || ![4, 6, 9, 12, 16, 103, 107].includes(size) || !(seconds > 0 && seconds < 86400)) return json({ error: "Invalid puzzle." }, 400);
    await env.DB.prepare("INSERT INTO puzzle_solves (user_id, day, size, seconds, mistakes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(user.id, body.day, size, seconds, Math.max(0, Math.round(Number(body.mistakes) || 0)), Date.now()).run();
    return json({ ok: true }, 201);
  }

  // Shuffle today's workout quest. reason "injury": quests with nothing fitness-related. reason "switch":
  // mode "day" (weekday: another day of their plan) or "random" (a surprise). One way: it stays for the day.
  if (resource === "game" && sub === "swap" && method === "POST") {
    if (!validDay(body.day)) return json({ error: "Enter a valid day." }, 400);
    const reason = body.reason === "switch" ? "switch" : "injury";
    let mode = null, wd = null;
    if (reason === "switch") {
      mode = body.mode === "day" ? "day" : "random";
      if (mode === "day") {
        wd = Number(body.weekday);
        const plan = planOn(await loadLog(env, user.id), body.day);
        if (!Number.isInteger(wd) || !plan?.days.some((d) => d.weekday === wd && d.exercises.length)) return json({ error: "Pick a day from your plan." }, 400);
      }
    }
    await env.DB.prepare("INSERT OR IGNORE INTO quest_swaps (user_id, day, reason, mode, plan_weekday, seed) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(user.id, body.day, reason, mode, wd, Math.floor(Math.random() * 1e6)).run();
    return json({ ok: true });
  }

  // Telling the flames what hurts: adds to the open injury, or opens one. Today is checked on, so nobody
  // gets asked again the same day.
  if (resource === "game" && sub === "injury" && method === "POST") {
    if (!validDay(body.day)) return json({ error: "Enter a valid day." }, 400);
    const areas = [...new Set((Array.isArray(body.areas) ? body.areas : []).filter((a) => a in AREAS))];
    if (!areas.length) return json({ error: "Pick where it hurts." }, 400);
    const open = await env.DB.prepare("SELECT id, areas FROM injuries WHERE user_id = ? AND healed_day IS NULL ORDER BY id DESC LIMIT 1").bind(user.id).first();
    if (open) {
      const merged = [...new Set([...parseAreas(open.areas), ...areas])].join(",");
      await env.DB.prepare("UPDATE injuries SET areas = ?, checked_day = ? WHERE id = ?").bind(merged, body.day, open.id).run();
    } else {
      await env.DB.prepare("INSERT INTO injuries (user_id, areas, started_day, checked_day, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(user.id, areas.join(","), body.day, body.day, Date.now()).run();
    }
    return json({ ok: true });
  }

  // The daily "how is it?": still healing (asked again tomorrow), or back to speed (it's over today).
  if (resource === "game" && sub === "injury-check" && method === "POST") {
    if (!validDay(body.day)) return json({ error: "Enter a valid day." }, 400);
    if (body.status === "better") {
      // Some parts are up to speed: they come off the list, and the injury ends when none are left.
      const gone = new Set(Array.isArray(body.areas) ? body.areas : []);
      const open = await env.DB.prepare("SELECT id, areas FROM injuries WHERE user_id = ? AND healed_day IS NULL").bind(user.id).all();
      for (const r of open.results) {
        const left = parseAreas(r.areas).filter((a) => !gone.has(a));
        if (left.length) await env.DB.prepare("UPDATE injuries SET areas = ?, checked_day = ? WHERE id = ?").bind(left.join(","), body.day, r.id).run();
        else await env.DB.prepare("UPDATE injuries SET healed_day = ? WHERE id = ?").bind(body.day, r.id).run();
      }
    } else if (body.status === "healed") await env.DB.prepare("UPDATE injuries SET healed_day = ? WHERE user_id = ? AND healed_day IS NULL").bind(body.day, user.id).run();
    else await env.DB.prepare("UPDATE injuries SET checked_day = ? WHERE user_id = ? AND healed_day IS NULL").bind(body.day, user.id).run();
    return json({ ok: true });
  }

  // Rest days. earn: today and yesterday both had a brain break, a meal or a guided workout (and neither
  // already paid for one) -> +1, up to REST_MAX. apply: spend one on a day that missed, within the last week.
  if (resource === "game" && sub === "rest" && method === "POST") {
    const today = body.today;
    if (!validDay(today)) return json({ error: "Enter a valid day." }, 400);
    const u = await env.DB.prepare("SELECT rest_tokens AS t, rest_credit AS c FROM users WHERE id = ?").bind(user.id).first();
    if (body.action === "earn") {
      const yesterday = addDays(today, -1);
      if (u.t >= REST_MAX || (u.c && u.c >= yesterday)) return json({ earned: false, tokens: u.t });
      const [a, b] = await Promise.all([doneAThing(env, user.id, today), doneAThing(env, user.id, yesterday)]);
      if (!a || !b) return json({ earned: false, tokens: u.t });
      await env.DB.prepare("UPDATE users SET rest_tokens = rest_tokens + 1, rest_credit = ? WHERE id = ?").bind(today, user.id).run();
      return json({ earned: true, tokens: u.t + 1 });
    }
    if (body.action === "apply") {
      const day = body.day;
      if (!validDay(day) || day > today || day < addDays(today, -REST_BACK)) return json({ error: "Pick a day from the last week." }, 400);
      const log = await loadLog(env, user.id);
      const facts = dayFacts(log);
      // Same rule as the coin: 2 of 3 (workout, brain break, food log) colors it, or a rest day / planned rest / injury.
      const things = await env.DB.prepare(
        `SELECT (SELECT 1 FROM meal_items WHERE user_id = ?1 AND day = ?2 LIMIT 1) AS m,
                (SELECT 1 FROM puzzle_solves WHERE user_id = ?1 AND day = ?2 LIMIT 1) AS b,
                (SELECT 1 FROM feed WHERE user_id = ?1 AND kind = 'workout' AND json_extract(data, '$.day') = ?2 LIMIT 1) AS g`,
      ).bind(user.id, day).first();
      const earned = (((facts.get(day)?.any || 0) > 0 || !!things.g) + !!things.m + !!things.b) >= 2;
      const plan = planOn(log, day);
      const plannedRest = !!plan && !log.swaps.has(day) && !plan.days.some((d) => d.weekday === weekday(day));
      if (earned || log.rest.has(day) || injuriesOn(log, day).length || plannedRest) return json({ error: "That day already counts." }, 409);
      const spent = await env.DB.prepare("UPDATE users SET rest_tokens = rest_tokens - 1 WHERE id = ? AND rest_tokens > 0").bind(user.id).run();
      if (!spent.meta.changes) return json({ error: "No rest days to spend." }, 409);
      await env.DB.prepare("INSERT OR IGNORE INTO rest_days (user_id, day) VALUES (?, ?)").bind(user.id, day).run();
      return json({ ok: true, tokens: u.t - 1 });
    }
    return json({ error: "Unknown rest action." }, 400);
  }

  if (resource === "game" && sub === "seen" && method === "POST") {
    const level = Number(body.level);
    if (!Number.isInteger(level) || level < 1) return json({ error: "Invalid level." }, 400);
    const { level_seen: before } = await env.DB.prepare("SELECT level_seen FROM users WHERE id = ?").bind(user.id).first();
    await env.DB.prepare("UPDATE users SET level_seen = MAX(level_seen, ?) WHERE id = ?").bind(level, user.id).run();
    if (level > before && level % 5 === 0) {
      // Every 5th level shows up for friends in the squad zone.
      await env.DB.prepare("INSERT INTO feed (user_id, kind, data, created_at) VALUES (?, 'level', ?, ?)")
        .bind(user.id, JSON.stringify({ level, title: levelTitle(level) }), Date.now()).run();
    }
    return json({ ok: true });
  }

  if (resource === "game" && !sub && method === "GET") {
    const today = url.searchParams.get("day");
    if (!validDay(today)) return json({ error: "Enter a valid day." }, 400);
    const log = await loadLog(env, user.id);
    let start = log.user.game_start;
    if (!start) {
      start = today; // everyone starts at Level 1, from the first time they see the game
      await env.DB.prepare("UPDATE users SET game_start = ? WHERE id = ? AND game_start = ''").bind(today, user.id).run();
    }
    const facts = dayFacts(log);
    let xp = 0;
    let todayXp = { xp: 0, lines: [] };
    const week = [];
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const r = dayXp(d, log, facts, streakAt(d, log, facts, today));
      xp += r.xp;
      if (d === today) todayXp = r;
    }
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      week.push({ day: d, xp: d >= start ? dayXp(d, log, facts, streakAt(d, log, facts, today)).xp : 0 });
    }
    const q = questsFor(today, log, facts);
    return json({
      ...levelFromXp(xp),
      xp,
      levelSeen: log.user.level_seen,
      streak: streakAt(today, log, facts, today),
      todayCounts: dayCounts(today, log, facts),
      today: { day: today, ...q, done: q.quests.filter((x) => x.done).length, xp: todayXp.xp, lines: todayXp.lines },
      injury: (() => {
        const h = injuryAt(log, today);
        return h && { areas: h.areas, labels: h.labels, checked: h.checked, avoid: [...h.avoid], cardio: h.cardio };
      })(),
      water: { glasses: log.water.get(today) || 0, goal: log.user.water_goal || 8 },
      week,
    });
  }
  return json({ error: "Not found." }, 404);
}

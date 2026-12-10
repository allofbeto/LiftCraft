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

/* ---------- loading what was logged ---------- */

async function loadLog(env, userId) {
  const q = (sql) => env.DB.prepare(sql).bind(userId);
  const [sets, meals, water, puzzles, goals, plans, user, swaps, rests] = await env.DB.batch([
    q(`SELECT s.day, s.exercise_id AS ex, s.weight, s.unit, COALESCE(s.reps, MIN(s.reps_left, s.reps_right)) AS reps,
              s.duration_sec AS sec, s.style, x.kind FROM sets s JOIN exercises x ON x.id = s.exercise_id
       WHERE s.user_id = ? ORDER BY s.day, s.id`),
    q("SELECT day, COUNT(DISTINCT meal) AS slots, SUM(protein) AS protein FROM meal_items WHERE user_id = ? GROUP BY day"),
    q("SELECT day, glasses FROM water_logs WHERE user_id = ?"),
    q("SELECT day, COUNT(*) AS n FROM puzzle_solves WHERE user_id = ? GROUP BY day"),
    q("SELECT protein FROM user_goals WHERE user_id = ?"),
    q("SELECT status, answers, plan, started_at, ended_at FROM coach_plans WHERE user_id = ? AND status IN ('active', 'ended') AND started_at IS NOT NULL ORDER BY started_at"),
    q("SELECT game_start, water_goal, level_seen FROM users WHERE id = ?"),
    q("SELECT day FROM quest_swaps WHERE user_id = ?"),
    q("SELECT day FROM rest_days WHERE user_id = ?"),
  ]);
  return {
    sets: sets.results,
    meals: new Map(meals.results.map((r) => [r.day, r])),
    water: new Map(water.results.map((r) => [r.day, r.glasses])),
    puzzles: new Map(puzzles.results.map((r) => [r.day, r.n])),
    swaps: new Set(swaps.results.map((r) => r.day)), // days the workout quest was swapped out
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
    if (!days.has(day)) days.set(day, { sets: 0, any: 0, cardioSec: 0, prs: new Set(), exercises: new Set(), dayBest: new Map() });
    return days.get(day);
  };
  for (const s of log.sets) {
    const f = get(s.day);
    f.any++;
    f.exercises.add(s.ex);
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
  const swapped = log.swaps.has(day);
  let training = null;
  if (swapped) {
    training = null; // swapped out: another quest takes its place
  } else if (planDay) {
    const ids = planDay.exercises.map((e) => e.exerciseId);
    const done = ids.filter((id) => f?.exercises.has(id)).length;
    training = q("plan", "torch", `Finish ${planDay.name}`, done, ids.length, { unit: "exercises", next: ids.find((id) => !f?.exercises.has(id)) ?? null });
  } else if (!plan) {
    training = q("workout", "torch", "Log a workout", f?.sets || 0, 3, { unit: "sets" });
  }
  const pool = [
    log.protein > 0 && !eatingCare
      ? q("protein", "sizzle", "Hit your protein", Math.round(meals?.protein || 0), Math.round(log.protein), { unit: "g" })
      : q("meals", "sizzle", "Log 3 meals", meals?.slots || 0, 3, { unit: "meals" }),
    q("water", "sizzle", "Drink your water", log.water.get(day) || 0, goal, { unit: "glasses" }),
    q("mind", "ember", "Solve a brain break", log.puzzles.get(day) || 0, 1, { unit: "puzzle" }),
    ...(doesCardio ? [q("move", "spark", "10 minutes of cardio", Math.floor((f?.cardioSec || 0) / 60), 10, { unit: "min" })] : []),
  ];
  const take = training ? 2 : 3;
  const start = dayNumber(day) % pool.length;
  const picked = Array.from({ length: Math.min(take, pool.length) }, (_, i) => pool[(start + i) % pool.length]);
  const quests = training ? [training, ...picked] : picked;
  return { quests, plan: !!plan, restDay: !!plan && !planDay, planDay: planDay?.name || null, swapped, canSwap: !!training && !training.done };
}

/* ---------- streak ---------- */

function dayCounts(day, log, facts) {
  if (log.rest.has(day)) return true; // a rest day keeps the streak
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

  // Swap today's workout quest for another one (an injury, say). One way: it stays swapped for the day.
  if (resource === "game" && sub === "swap" && method === "POST") {
    if (!validDay(body.day)) return json({ error: "Enter a valid day." }, 400);
    await env.DB.prepare("INSERT OR IGNORE INTO quest_swaps (user_id, day) VALUES (?, ?)").bind(user.id, body.day).run();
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
      if (log.rest.has(day) || dayCounts(day, log, facts)) return json({ error: "That day already counts." }, 409);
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
      water: { glasses: log.water.get(today) || 0, goal: log.user.water_goal || 8 },
      week,
    });
  }
  return json({ error: "Not found." }, 404);
}

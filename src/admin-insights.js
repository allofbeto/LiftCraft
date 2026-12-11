// The admin panel's Insights: who's using TorchRep, what they do, and what it costs to run.
//
//   insights(env, url)                      GET    /api/admin/usage?days=30
//   addCost(env, request, admin)            POST   /api/admin/costs { name, amount, period }
//   removeCost(env, request, admin, id)     DELETE /api/admin/costs/:id
//
// "Active" means they logged something that day (a set, a food, water or a brain game), on their
// own calendar. Opening the app without logging anything counts only toward "opened the app".

import { json } from "./util.js";
import { audit } from "./security.js";
import { costUsd, FEATURES, priceOf } from "./usage.js";
import { gameOf, gameLabel, AI_SUMS, round } from "./admin-usage.js";

const DAY = 864e5;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayNumber = (iso) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const RETENTION_WEEKS = 8; // signup weeks shown
const RETENTION_SPAN = 5; // weeks followed: week 0 (their first 7 days) to week 4
const LIST = 15;

// Every (person, day) with something logged, since a day.
const ACTIVITY = `
  SELECT user_id, day FROM sets WHERE day >= ?1
  UNION SELECT user_id, day FROM meal_items WHERE day >= ?1
  UNION SELECT user_id, day FROM water_logs WHERE day >= ?1
  UNION SELECT user_id, day FROM puzzle_solves WHERE day >= ?1`;
const HAS_LOGGED = ["sets", "meal_items", "water_logs", "puzzle_solves"]
  .map((t) => `EXISTS (SELECT 1 FROM ${t} x WHERE x.user_id = u.id)`).join(" OR ");

const person = (u) => ({
  id: u.public_id, name: `${u.first_name} ${u.last_name}`, email: u.email,
  joinedAt: u.created_at ? `${u.created_at.replace(" ", "T")}Z` : null,
  lastActiveAt: u.last_active_at ? new Date(u.last_active_at).toISOString() : null,
});

export async function insights(env, url) {
  const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
  const now = Date.now(), today = Math.floor(now / DAY);
  const from = isoDay(now - (days - 1) * DAY); // the period: `days` days ending today
  const prevFrom = isoDay(now - (2 * days - 1) * DAY); // the same length just before it
  const lookback = isoDay(now - Math.max(2 * days, RETENTION_WEEKS * 7 + 7) * DAY);
  const sinceMs = Date.parse(`${from}T00:00:00Z`), prevMs = Date.parse(`${prevFrom}T00:00:00Z`);
  const monthMs = Date.parse(`${isoDay(now).slice(0, 7)}-01T00:00:00Z`);
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);

  const batch = await env.DB.batch([
    q("SELECT id, public_id, first_name, last_name, email, status, created_at, last_active_at, beta_since FROM users"),
    q(ACTIVITY, lookback),
    q(`SELECT u.id FROM users u WHERE ${HAS_LOGGED}`),
    q(`SELECT day, user_id, COUNT(*) AS n FROM sets WHERE day >= ?1 GROUP BY day, user_id`, prevFrom),
    q(`SELECT substr(logged_at, 12, 2) AS hour, COUNT(*) AS n FROM sets WHERE day >= ?1 AND logged_at IS NOT NULL GROUP BY hour`, from),
    q(`SELECT
         (SELECT COUNT(DISTINCT user_id) FROM sets WHERE day >= ?1) AS lifters,
         (SELECT COUNT(*) FROM sets WHERE day >= ?1) AS sets,
         (SELECT COUNT(*) FROM sets WHERE day >= ?4 AND day < ?1) AS prev_sets,
         (SELECT COUNT(DISTINCT user_id) FROM meal_items WHERE day >= ?1) AS eaters,
         (SELECT COUNT(*) FROM meal_items WHERE day >= ?1) AS foods,
         (SELECT COUNT(*) FROM meal_items WHERE day >= ?4 AND day < ?1) AS prev_foods,
         (SELECT COUNT(DISTINCT user_id) FROM water_logs WHERE day >= ?1) AS hydrators,
         (SELECT COUNT(DISTINCT user_id) FROM puzzle_solves WHERE day >= ?1) AS thinkers,
         (SELECT COUNT(*) FROM puzzle_solves WHERE day >= ?1) AS puzzles,
         (SELECT COUNT(DISTINCT user_id) FROM coach_plans WHERE created_at >= ?2) AS planners,
         (SELECT COUNT(*) FROM coach_plans WHERE created_at >= ?2) AS plans,
         (SELECT COUNT(*) FROM coach_plans WHERE created_at >= ?2 AND source = 'template') AS fallback_plans,
         (SELECT COUNT(DISTINCT user_id) FROM label_scans WHERE created_at >= ?2) AS scanners,
         (SELECT COUNT(*) FROM label_scans WHERE created_at >= ?2) AS scans,
         (SELECT COUNT(*) FROM friendships WHERE created_at >= ?2) AS friendships,
         (SELECT COUNT(*) FROM recipes WHERE created_at >= ?3) AS recipes,
         (SELECT COUNT(*) FROM waitlist) AS waitlist,
         (SELECT COUNT(*) FROM beta_testers WHERE status = 'pending') AS pending,
         (SELECT COUNT(*) FROM jobs WHERE type = 'email' AND status = 'done' AND finished_at >= ?5) AS emails_sent,
         (SELECT COUNT(*) FROM jobs WHERE type = 'email' AND status = 'failed' AND finished_at >= ?5) AS emails_failed,
         (SELECT COALESCE(SUM(length(data)), 0) FROM avatars) AS avatar_bytes`,
      from, sinceMs, `${from} 00:00:00`, prevFrom, now - 30 * DAY),
    q(`SELECT user_id, feature, model, created_at >= ?1 AS current, ${AI_SUMS} FROM ai_usage WHERE created_at >= ?2 GROUP BY user_id, feature, model, current`, sinceMs, prevMs),
    q(`SELECT date(created_at / 1000, 'unixepoch') AS d, model, ${AI_SUMS} FROM ai_usage WHERE created_at >= ? GROUP BY d, model`, sinceMs),
    q(`SELECT model, created_at >= ?1 AS this_month, created_at >= ?2 AS last30, ${AI_SUMS}, MIN(created_at) AS first FROM ai_usage GROUP BY model, this_month, last30`, monthMs, now - 30 * DAY),
    q(`SELECT size, COUNT(*) AS plays, COUNT(DISTINCT user_id) AS players, AVG(seconds) AS avg_seconds, AVG(mistakes) AS avg_mistakes
       FROM puzzle_solves WHERE day >= ? GROUP BY size ORDER BY plays DESC`, from),
    q("SELECT id, name, amount_usd, period FROM operating_costs ORDER BY id"),
  ]);
  const [users, activity, ever, setRows, hours, featureRows, aiRows, aiDaily, aiTotals, games, costs] = batch.map((r) => r.results);
  const f = featureRows[0];

  /* ---------- people and activity ---------- */
  const byId = new Map(users.map((u) => [u.id, u]));
  const joined = new Map(users.map((u) => [u.id, u.created_at ? dayNumber(u.created_at) : 0]));
  const daysOf = new Map(); // id -> Set of day numbers with something logged
  for (const r of activity) {
    if (!byId.has(r.user_id)) continue;
    (daysOf.get(r.user_id) || daysOf.set(r.user_id, new Set()).get(r.user_id)).add(dayNumber(r.day));
  }
  const first = today - days + 1;
  const activeIn = (lo, hi) => [...daysOf].filter(([, set]) => [...set].some((d) => d >= lo && d <= hi)).map(([id]) => id);
  const active = activeIn(first, today), prevActive = activeIn(first - days, first - 1);
  const personDays = [...daysOf.values()].reduce((s, set) => s + [...set].filter((d) => d >= first && d <= today).length, 0);
  const perDay = (d) => [...daysOf.values()].filter((set) => set.has(d)).length;
  const series = (value) => Array.from({ length: days }, (_, i) => ({ day: isoDay((first + i) * DAY), n: value(first + i) }));
  const mau = activeIn(today - 29, today).length;
  const avgDau = Array.from({ length: 30 }, (_, i) => perDay(today - i)).reduce((a, b) => a + b, 0) / 30;
  const opened = (ms) => users.filter((u) => u.last_active_at >= now - ms).length;
  const newIn = (lo, hi) => users.filter((u) => joined.get(u.id) >= lo && joined.get(u.id) <= hi);
  const fresh = newIn(first, today);

  // New accounts in the period, and how far they got.
  const everLogged = new Set(ever.map((r) => r.id));
  const funnel = [
    { label: "Signed up", n: fresh.length },
    { label: "Logged something", n: fresh.filter((u) => everLogged.has(u.id)).length },
    { label: "Logged on 2 or more days", n: fresh.filter((u) => (daysOf.get(u.id)?.size || 0) >= 2).length },
    { label: "Logged in the last 7 days", n: fresh.filter((u) => [...(daysOf.get(u.id) || [])].some((d) => d > today - 7)).length },
  ];

  // Of the people who joined in a week, who was still logging N weeks after joining. A person only
  // counts for a week once that whole week of theirs is over.
  const retention = Array.from({ length: RETENTION_WEEKS }, (_, w) => {
    const hi = today - w * 7, lo = hi - 6;
    const cohort = newIn(lo, hi);
    return {
      from: isoDay(lo * DAY), people: cohort.length,
      weeks: Array.from({ length: RETENTION_SPAN }, (_, k) => {
        const done = cohort.filter((u) => joined.get(u.id) + (k + 1) * 7 <= today + 1);
        if (!done.length) return null;
        const stayed = done.filter((u) => {
          const start = joined.get(u.id) + k * 7;
          return [...(daysOf.get(u.id) || [])].some((d) => d >= start && d < start + 7);
        });
        return Math.round((stayed.length / done.length) * 100);
      }),
    };
  }).filter((c) => c.people);

  const setsBy = new Map();
  for (const r of setRows) if (dayNumber(r.day) >= first) setsBy.set(r.user_id, (setsBy.get(r.user_id) || 0) + r.n);
  const mostActive = active
    .map((id) => ({ ...person(byId.get(id)), activeDays: [...daysOf.get(id)].filter((d) => d >= first && d <= today).length, sets: setsBy.get(id) || 0 }))
    .sort((a, b) => b.activeDays - a.activeDays || b.sets - a.sets).slice(0, 10);
  const accounts = users.filter((u) => u.status === "active");
  const neverLogged = accounts.filter((u) => !everLogged.has(u.id) && joined.get(u.id) <= today - 2).sort((a, b) => b.id - a.id);
  const quiet = accounts.filter((u) => everLogged.has(u.id) && (u.last_active_at || 0) < now - 14 * DAY)
    .sort((a, b) => (b.last_active_at || 0) - (a.last_active_at || 0));

  // When people train: sets by weekday (their calendar) and by hour (their clock).
  const weekday = Array(7).fill(0);
  for (const r of setRows) if (dayNumber(r.day) >= first) weekday[(dayNumber(r.day) + 4) % 7] += r.n; // day 0 was a Thursday
  const byHour = new Map(hours.map((r) => [Number(r.hour), r.n]));

  /* ---------- cost ---------- */
  const sum = (rows) => rows.reduce((s, r) => s + costUsd(r), 0);
  const current = aiRows.filter((r) => r.current), previous = aiRows.filter((r) => !r.current);
  const group = (rows, key, init) => {
    const out = new Map();
    for (const r of rows) {
      const g = out.get(key(r)) || { ...init(r), calls: 0, costUsd: 0 };
      g.calls += r.calls; g.costUsd += costUsd(r);
      out.set(key(r), g);
    }
    return [...out.values()].map((g) => ({ ...g, costUsd: round(g.costUsd) })).sort((a, b) => b.costUsd - a.costUsd);
  };
  const dailyCost = new Map();
  for (const r of aiDaily) dailyCost.set(dayNumber(r.d), (dailyCost.get(dayNumber(r.d)) || 0) + costUsd(r));
  const fixed = costs.map((c) => ({ id: c.id, name: c.name, amountUsd: c.amount_usd, period: c.period, monthlyUsd: round(c.period === "year" ? c.amount_usd / 12 : c.amount_usd, 2) }));
  const fixedMonthly = fixed.reduce((s, c) => s + c.monthlyUsd, 0);
  const ai30 = sum(aiTotals.filter((r) => r.last30));
  const monthly = fixedMonthly + ai30;

  return json({
    days,
    people: {
      total: users.length, suspended: users.filter((u) => u.status === "suspended").length, beta: users.filter((u) => u.beta_since).length,
      waitlist: f.waitlist, pendingApplications: f.pending,
      new: fresh.length, prevNew: newIn(first - days, first - 1).length,
      active: active.length, prevActive: prevActive.length,
      daysPerActive: active.length ? round(personDays / active.length, 1) : 0,
      opened1: opened(DAY), opened7: opened(7 * DAY), opened30: opened(30 * DAY),
      stickiness: mau ? Math.round((avgDau / mau) * 100) : 0,
    },
    activeDaily: series(perDay),
    signupsDaily: series((d) => users.filter((u) => joined.get(u.id) === d).length),
    funnel,
    retention,
    mostActive,
    neverLogged: { total: neverLogged.length, people: neverLogged.slice(0, LIST).map(person) },
    quiet: { total: quiet.length, people: quiet.slice(0, LIST).map(person) },
    activity: {
      sets: f.sets, prevSets: f.prev_sets, foods: f.foods, prevFoods: f.prev_foods,
      setsDaily: series((d) => setRows.filter((r) => dayNumber(r.day) === d).reduce((s, r) => s + r.n, 0)),
      weekdays: weekday.map((n, i) => ({ label: WEEKDAYS[i], n })),
      hours: Array.from({ length: 24 }, (_, h) => ({ label: `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`, n: byHour.get(h) || 0 })),
      features: [
        { label: "Lifting and cardio", people: f.lifters, total: `${f.sets} sets` },
        { label: "Meals", people: f.eaters, total: `${f.foods} foods` },
        { label: "Water", people: f.hydrators, total: "" },
        { label: "Brain games", people: f.thinkers, total: `${f.puzzles} solved` },
        { label: "Training plans", people: f.planners, total: `${f.plans} built` },
        { label: "Label scans", people: f.scanners, total: `${f.scans} scans` },
        { label: "Squad friendships", people: null, total: `${f.friendships} made` },
        { label: "Recipes", people: null, total: `${f.recipes} created` },
      ],
      games: games.map((g) => ({ game: gameOf(g.size), label: gameLabel(g.size), plays: g.plays, players: g.players, avgSeconds: Math.round(g.avg_seconds), avgMistakes: round(g.avg_mistakes, 1) })),
    },
    costs: {
      monthlyUsd: round(monthly),
      fixedMonthlyUsd: round(fixedMonthly, 2),
      ai30Usd: round(ai30),
      perActiveUsd: mau ? round(monthly / mau) : null,
      perAccountUsd: users.length ? round(monthly / users.length) : null,
      active30: mau,
      aiMonthToDateUsd: round(sum(aiTotals.filter((r) => r.this_month))),
      aiAllTimeUsd: round(sum(aiTotals)),
      aiPeriodUsd: round(sum(current)),
      aiPrevUsd: round(sum(previous)),
      aiCalls: current.reduce((s, r) => s + r.calls, 0),
      trackingSince: aiTotals.length ? new Date(Math.min(...aiTotals.map((r) => r.first))).toISOString() : null,
      unpricedModels: [...new Set(aiTotals.map((r) => r.model))].filter((m) => !priceOf(m).known),
      byFeature: group(current, (r) => r.feature, (r) => ({ label: FEATURES[r.feature] || r.feature })),
      topUsers: group(current, (r) => r.user_id, (r) => {
        const u = byId.get(r.user_id);
        return u ? { id: u.public_id, name: `${u.first_name} ${u.last_name}` } : { id: null, name: "Deleted accounts" };
      }).slice(0, 10),
      daily: series((d) => round(dailyCost.get(d) || 0)),
      fixed,
    },
    health: {
      emailsSent30: f.emails_sent, emailsFailed30: f.emails_failed,
      plans: f.plans, fallbackPlans: f.fallback_plans,
      databaseBytes: batch.at(-1).meta?.size_after ?? null,
      avatarBytes: f.avatar_bytes,
    },
  });
}

export async function addCost(env, request, admin) {
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const amount = Number(body.amount);
  const period = body.period === "year" ? "year" : "month";
  if (!name) return json({ error: "Say what the cost is for." }, 400);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e6) return json({ error: "Enter the amount in US dollars." }, 400);
  await env.DB.prepare("INSERT INTO operating_costs (name, amount_usd, period, created_at) VALUES (?, ?, ?, ?)")
    .bind(name, Math.round(amount * 100) / 100, period, Date.now()).run();
  await audit(env, request, { actor: admin, action: "admin.cost_add", details: { name, amount, period } });
  return json({ ok: true }, 201);
}

export async function removeCost(env, request, admin, id) {
  const row = await env.DB.prepare("DELETE FROM operating_costs WHERE id = ? RETURNING name").bind(Number(id) || 0).first();
  if (!row) return json({ error: "Not found." }, 404);
  await audit(env, request, { actor: admin, action: "admin.cost_remove", details: { name: row.name } });
  return json({ ok: true });
}

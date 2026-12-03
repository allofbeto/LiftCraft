// What people use, and what the AI costs, for the admin panel.
//
//   enrichUsers(env, ids)   per-account sets, brain games and AI cost, for the account list
//   userUsage(env, userId)  one account's AI cost and brain games
//   usageOverview(env, url) GET /api/admin/usage?days=30: the whole app at a glance
//
// AI cost comes from the tokens each call recorded (src/usage.js). Calls made before that was
// added aren't in it. Brain games come from solved puzzles (puzzle_solves): a game that was
// started and left isn't recorded.

import { json } from "./util.js";
import { costUsd, FEATURES, priceOf } from "./usage.js";

// A puzzle's size is a sudoku's side (4, 6, 9) or a memory board's card count (12, 16).
export const gameOf = (size) => (size <= 9 ? "sudoku" : "memory");
export const GAME_LABELS = { 4: "Sudoku 4×4", 6: "Sudoku 6×6", 9: "Sudoku 9×9", 12: "Memory, 12 cards", 16: "Memory, 16 cards" };
const gameLabel = (size) => GAME_LABELS[size] || (gameOf(size) === "sudoku" ? `Sudoku ${size}×${size}` : `Memory, ${size} cards`);

const day = (offset = 0) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const AI_SUMS = `SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
  SUM(cache_write_tokens) AS cache_write_tokens, SUM(cache_read_tokens) AS cache_read_tokens, COUNT(*) AS calls`;
const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

// Sets, brain games and AI cost for these accounts (internal ids). Returns Map(id -> numbers).
export async function enrichUsers(env, ids) {
  const out = new Map(ids.map((id) => [id, { sets: 0, brain: 0, aiCalls: 0, aiCostUsd: 0 }]));
  if (!ids.length) return out;
  const [sets, brain, ai] = await Promise.all([
    env.DB.prepare("SELECT user_id, COUNT(*) AS n FROM sets GROUP BY user_id").all(),
    env.DB.prepare("SELECT user_id, COUNT(*) AS n FROM puzzle_solves GROUP BY user_id").all(),
    env.DB.prepare(`SELECT user_id, model, ${AI_SUMS} FROM ai_usage WHERE user_id IS NOT NULL GROUP BY user_id, model`).all(),
  ]);
  for (const r of sets.results) if (out.has(r.user_id)) out.get(r.user_id).sets = r.n;
  for (const r of brain.results) if (out.has(r.user_id)) out.get(r.user_id).brain = r.n;
  for (const r of ai.results) {
    const o = out.get(r.user_id);
    if (!o) continue;
    o.aiCalls += r.calls;
    o.aiCostUsd += costUsd(r);
  }
  for (const o of out.values()) o.aiCostUsd = round(o.aiCostUsd);
  return out;
}

// One account: what the AI cost them, and which brain games they play.
export async function userUsage(env, userId) {
  const [byFeature, recent, games] = await Promise.all([
    env.DB.prepare(`SELECT feature, model, ${AI_SUMS}, MAX(created_at) AS last FROM ai_usage WHERE user_id = ? GROUP BY feature, model`).bind(userId).all(),
    env.DB.prepare("SELECT * FROM ai_usage WHERE user_id = ? ORDER BY created_at DESC LIMIT 10").bind(userId).all(),
    env.DB.prepare(
      `SELECT size, COUNT(*) AS plays, AVG(seconds) AS avg_seconds, MIN(seconds) AS best_seconds, SUM(mistakes) AS mistakes, MAX(created_at) AS last
       FROM puzzle_solves WHERE user_id = ? GROUP BY size ORDER BY plays DESC`,
    ).bind(userId).all(),
  ]);
  const features = new Map();
  let total = 0, calls = 0, inTok = 0, outTok = 0;
  for (const r of byFeature.results) {
    const c = costUsd(r);
    total += c; calls += r.calls; inTok += r.input_tokens; outTok += r.output_tokens;
    const f = features.get(r.feature) || { feature: r.feature, label: FEATURES[r.feature] || r.feature, calls: 0, costUsd: 0, lastAt: 0 };
    f.calls += r.calls; f.costUsd += c; f.lastAt = Math.max(f.lastAt, r.last);
    features.set(r.feature, f);
  }
  return {
    ai: {
      calls, inputTokens: inTok, outputTokens: outTok, costUsd: round(total),
      byFeature: [...features.values()].map((f) => ({ ...f, costUsd: round(f.costUsd), lastAt: new Date(f.lastAt).toISOString() })).sort((a, b) => b.costUsd - a.costUsd),
      recent: recent.results.map((r) => ({
        at: new Date(r.created_at).toISOString(), feature: FEATURES[r.feature] || r.feature, model: r.model,
        inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: round(costUsd(r), 5),
      })),
    },
    brain: {
      plays: games.results.reduce((s, g) => s + g.plays, 0),
      games: games.results.map((g) => ({
        size: g.size, game: gameOf(g.size), label: gameLabel(g.size), plays: g.plays, avgSeconds: Math.round(g.avg_seconds), bestSeconds: g.best_seconds,
        mistakes: g.mistakes, lastAt: new Date(g.last).toISOString(),
      })),
    },
  };
}

// The whole app at a glance, over the last `days` days (7, 30 or 90).
export async function usageOverview(env, url) {
  const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
  const since = day(-days), sinceMs = Date.now() - days * 864e5;
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  const sqlDay = (n) => `datetime('now','-${n} days')`;

  const [people, activeDaily, signups, features, aiModels, aiFeatures, aiDaily, aiTop, aiAll, gameRows, gameTop, gameDaily, setsDaily] = (await env.DB.batch([
    q(`SELECT COUNT(*) AS total,
         SUM(status = 'suspended') AS suspended, SUM(beta_since IS NOT NULL) AS beta,
         SUM(last_active_at >= ?1) AS d1, SUM(last_active_at >= ?2) AS d7, SUM(last_active_at >= ?3) AS d30,
         SUM(created_at >= ${sqlDay(7)}) AS new7, SUM(created_at >= ${sqlDay(30)}) AS new30,
         (SELECT COUNT(*) FROM waitlist) AS waitlist,
         (SELECT COUNT(*) FROM beta_testers WHERE status = 'pending') AS pending
       FROM users`, Date.now() - 864e5, Date.now() - 7 * 864e5, Date.now() - 30 * 864e5),
    q(`SELECT d, COUNT(DISTINCT user_id) AS n FROM (
         SELECT day AS d, user_id FROM sets WHERE day >= ?1
         UNION ALL SELECT day, user_id FROM meal_items WHERE day >= ?1
         UNION ALL SELECT day, user_id FROM puzzle_solves WHERE day >= ?1
         UNION ALL SELECT day, user_id FROM water_logs WHERE day >= ?1)
       GROUP BY d ORDER BY d`, since),
    q("SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n FROM users WHERE created_at >= ? GROUP BY d ORDER BY d", `${since} 00:00:00`),
    q(`SELECT
         (SELECT COUNT(DISTINCT user_id) FROM sets WHERE day >= ?1) AS lifters,
         (SELECT COUNT(*) FROM sets WHERE day >= ?1) AS sets,
         (SELECT COUNT(DISTINCT user_id) FROM meal_items WHERE day >= ?1) AS eaters,
         (SELECT COUNT(*) FROM meal_items WHERE day >= ?1) AS foods,
         (SELECT COUNT(DISTINCT user_id) FROM water_logs WHERE day >= ?1) AS hydrators,
         (SELECT COUNT(DISTINCT user_id) FROM puzzle_solves WHERE day >= ?1) AS thinkers,
         (SELECT COUNT(*) FROM puzzle_solves WHERE day >= ?1) AS puzzles,
         (SELECT COUNT(DISTINCT user_id) FROM coach_plans WHERE created_at >= ?2) AS planners,
         (SELECT COUNT(*) FROM coach_plans WHERE created_at >= ?2) AS plans,
         (SELECT COUNT(DISTINCT user_id) FROM label_scans WHERE created_at >= ?2) AS scanners,
         (SELECT COUNT(*) FROM label_scans WHERE created_at >= ?2) AS scans,
         (SELECT COUNT(*) FROM friendships WHERE created_at >= ?2) AS friendships,
         (SELECT COUNT(*) FROM recipes WHERE created_at >= ?3) AS recipes`, since, sinceMs, `${since} 00:00:00`),
    q(`SELECT model, ${AI_SUMS} FROM ai_usage WHERE created_at >= ? GROUP BY model`, sinceMs),
    q(`SELECT feature, model, ${AI_SUMS} FROM ai_usage WHERE created_at >= ? GROUP BY feature, model`, sinceMs),
    q(`SELECT date(created_at / 1000, 'unixepoch') AS d, model, ${AI_SUMS} FROM ai_usage WHERE created_at >= ? GROUP BY d, model ORDER BY d`, sinceMs),
    q(`SELECT a.user_id, u.public_id, u.first_name, u.last_name, u.email, a.model, ${AI_SUMS}
       FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id WHERE a.created_at >= ? GROUP BY a.user_id, a.model`, sinceMs),
    q(`SELECT model, ${AI_SUMS}, MIN(created_at) AS first FROM ai_usage GROUP BY model`),
    q(`SELECT size, COUNT(*) AS plays, COUNT(DISTINCT user_id) AS players, AVG(seconds) AS avg_seconds, AVG(mistakes) AS avg_mistakes
       FROM puzzle_solves WHERE day >= ? GROUP BY size ORDER BY plays DESC`, since),
    q(`SELECT p.user_id, u.public_id, u.first_name, u.last_name, p.size, COUNT(*) AS plays
       FROM puzzle_solves p JOIN users u ON u.id = p.user_id WHERE p.day >= ? GROUP BY p.user_id, p.size`, since),
    q("SELECT day AS d, COUNT(*) AS n FROM puzzle_solves WHERE day >= ? GROUP BY day ORDER BY day", since),
    q("SELECT day AS d, COUNT(*) AS n FROM sets WHERE day >= ? GROUP BY day ORDER BY day", since),
  ])).map((r) => r.results);

  // AI: dollars from tokens.
  const sumCost = (rows) => rows.reduce((s, r) => s + costUsd(r), 0);
  const aiCalls = aiModels.reduce((s, r) => s + r.calls, 0);
  const byFeature = new Map();
  for (const r of aiFeatures) {
    const f = byFeature.get(r.feature) || { feature: r.feature, label: FEATURES[r.feature] || r.feature, calls: 0, costUsd: 0 };
    f.calls += r.calls; f.costUsd += costUsd(r);
    byFeature.set(r.feature, f);
  }
  const dailyCost = new Map();
  for (const r of aiDaily) dailyCost.set(r.d, (dailyCost.get(r.d) || 0) + costUsd(r));
  const perUser = new Map();
  for (const r of aiTop) {
    const k = r.user_id ?? "deleted";
    const u = perUser.get(k) || { id: r.public_id || null, name: r.public_id ? `${r.first_name} ${r.last_name}` : "Deleted accounts", email: r.email || "", calls: 0, costUsd: 0 };
    u.calls += r.calls; u.costUsd += costUsd(r);
    perUser.set(k, u);
  }
  const totalCost = sumCost(aiModels);
  const activeUsers = Math.max(1, people[0].d30 || 0);

  // Brain games: which ones, how often, and who plays.
  const players = new Map();
  for (const r of gameTop) {
    const p = players.get(r.user_id) || { id: r.public_id, name: `${r.first_name} ${r.last_name}`, plays: 0, top: null, topPlays: 0 };
    p.plays += r.plays;
    if (r.plays > p.topPlays) { p.top = gameLabel(r.size); p.topPlays = r.plays; }
    players.set(r.user_id, p);
  }
  const gameTotals = { sudoku: 0, memory: 0 };
  for (const g of gameRows) gameTotals[gameOf(g.size)] += g.plays;

  const unpriced = [...new Set([...aiModels, ...aiAll].map((r) => r.model))].filter((m) => !priceOf(m).known);
  return json({
    days,
    people: {
      total: people[0].total, active1: people[0].d1, active7: people[0].d7, active30: people[0].d30,
      new7: people[0].new7, new30: people[0].new30, suspended: people[0].suspended, beta: people[0].beta,
      waitlist: people[0].waitlist, pendingApplications: people[0].pending,
    },
    activeDaily: activeDaily.map((r) => ({ day: r.d, n: r.n })),
    signupsDaily: signups.map((r) => ({ day: r.d, n: r.n })),
    setsDaily: setsDaily.map((r) => ({ day: r.d, n: r.n })),
    features: features[0],
    ai: {
      calls: aiCalls,
      inputTokens: aiModels.reduce((s, r) => s + r.input_tokens, 0),
      outputTokens: aiModels.reduce((s, r) => s + r.output_tokens, 0),
      costUsd: round(totalCost),
      costPerActiveUser: round(totalCost / activeUsers),
      allTimeCostUsd: round(sumCost(aiAll)),
      allTimeCalls: aiAll.reduce((s, r) => s + r.calls, 0),
      trackingSince: aiAll.length ? new Date(Math.min(...aiAll.map((r) => r.first))).toISOString() : null,
      models: aiModels.map((r) => ({ model: r.model, calls: r.calls, costUsd: round(costUsd(r)), priced: priceOf(r.model).known })),
      unpricedModels: unpriced,
      byFeature: [...byFeature.values()].map((f) => ({ ...f, costUsd: round(f.costUsd) })).sort((a, b) => b.costUsd - a.costUsd),
      daily: [...dailyCost].map(([d, c]) => ({ day: d, costUsd: round(c) })),
      topUsers: [...perUser.values()].map((u) => ({ ...u, costUsd: round(u.costUsd) })).sort((a, b) => b.costUsd - a.costUsd).slice(0, 10),
    },
    brain: {
      plays: gameRows.reduce((s, g) => s + g.plays, 0),
      players: players.size,
      sudoku: gameTotals.sudoku,
      memory: gameTotals.memory,
      games: gameRows.map((g) => ({
        size: g.size, game: gameOf(g.size), label: gameLabel(g.size), plays: g.plays, players: g.players,
        avgSeconds: Math.round(g.avg_seconds), avgMistakes: round(g.avg_mistakes, 1),
      })),
      topPlayers: [...players.values()].sort((a, b) => b.plays - a.plays).slice(0, 10),
      daily: gameDaily.map((r) => ({ day: r.d, n: r.n })),
    },
  });
}

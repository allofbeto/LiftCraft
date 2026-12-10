// What people use, and what the AI costs, for the admin panel.
//
//   enrichUsers(env, ids)   per-account sets, brain games and AI cost, for the account list
//   userUsage(env, userId)  one account's AI cost and brain games
//
// The whole-app numbers are in src/admin-insights.js.
//
// AI cost comes from the tokens each call recorded (src/usage.js). Calls made before that was
// added aren't in it. Brain games come from solved puzzles (puzzle_solves): a game that was
// started and left isn't recorded.

import { costUsd, FEATURES } from "./usage.js";

// A puzzle's size is a sudoku's side (4, 6, 9), a memory board's card count (12, 16), or a Brain
// Academy game's code (101 up). Only 103 and 107 are still played; the rest name past solves.
const ACADEMY = { 101: ["says", "Spark Says"], 102: ["mines", "Hot Spots"], 103: ["merge", "Heat Merge"], 104: ["math", "Mental Math"], 105: ["stroop", "Stroop Test"], 106: ["reaction", "Reaction Test"], 107: ["scramble", "Word Scramble"] };
export const gameOf = (size) => ACADEMY[size]?.[0] || (size <= 9 ? "sudoku" : "memory");
export const GAME_LABELS = { 4: "Sudoku 4×4", 6: "Sudoku 6×6", 9: "Sudoku 9×9", 12: "Memory, 12 cards", 16: "Memory, 16 cards" };
export const gameLabel = (size) => GAME_LABELS[size] || ACADEMY[size]?.[1] || (gameOf(size) === "sudoku" ? `Sudoku ${size}×${size}` : `Memory, ${size} cards`);

export const AI_SUMS = `SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens,
  SUM(cache_write_tokens) AS cache_write_tokens, SUM(cache_read_tokens) AS cache_read_tokens, COUNT(*) AS calls`;
export const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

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

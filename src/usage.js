// What the AI features cost. Every call to Claude records its token counts (recordAi), and the
// admin panel turns them into dollars with the prices below.
//
// Prices are US dollars per million tokens, from Anthropic's published list. If a price changes,
// edit it here: the history is stored as tokens, so every past call is re-priced too.
// Cache reads and writes are listed only where the list gives them; otherwise a read is 0.1x
// the input price and a write 1.25x. A model that isn't listed is priced as the most expensive
// one, so a new model never makes the total look smaller than it is.

const PRICES = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-opus-4-8": { input: 5, output: 25 },
};
const FALLBACK_PRICE = { input: 10, output: 50 };

export function priceOf(model) {
  const p = PRICES[model] || FALLBACK_PRICE;
  return { input: p.input, output: p.output, cacheRead: p.cacheRead ?? p.input * 0.1, cacheWrite: p.cacheWrite ?? p.input * 1.25, known: !!PRICES[model] };
}

// A row with token sums (input_tokens, output_tokens, cache_write_tokens, cache_read_tokens) and a model.
export function costUsd(row) {
  const p = priceOf(row.model);
  return (
    ((row.input_tokens || 0) * p.input +
      (row.output_tokens || 0) * p.output +
      (row.cache_write_tokens || 0) * p.cacheWrite +
      (row.cache_read_tokens || 0) * p.cacheRead) / 1e6
  );
}

export const FEATURES = { plan: "Training plan", review: "Routine review", label: "Nutrition label scan", front: "Package front scan" };

// Records one call. `usage` is response.usage from the Anthropic SDK. Never throws: the person's
// request matters more than the bookkeeping.
export async function recordAi(env, userId, feature, model, usage) {
  try {
    if (!usage) return;
    await env.DB.prepare(
      `INSERT INTO ai_usage (user_id, feature, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(userId ?? null, feature, model, usage.input_tokens || 0, usage.output_tokens || 0,
        usage.cache_creation_input_tokens || 0, usage.cache_read_input_tokens || 0, Date.now())
      .run();
  } catch (e) {
    console.error("ai usage:", e);
  }
}

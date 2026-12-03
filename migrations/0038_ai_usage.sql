-- What each AI call used, so the admin panel can show what each person costs. Tokens are stored,
-- not dollars: prices live in src/usage.js, so a price change fixes the history too.
-- user_id has no foreign key and is set to NULL when an account is deleted, so the money already
-- spent stays in the totals without staying tied to the person.
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  feature TEXT NOT NULL,            -- plan | review | label | front
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_ai_usage_user ON ai_usage(user_id, created_at);
CREATE INDEX idx_ai_usage_time ON ai_usage(created_at);

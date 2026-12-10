-- Rest days: earned by doing a brain break, logging a meal or finishing a guided workout two days in a row,
-- then spent on a day that missed, which lights its coin and keeps the streak.
ALTER TABLE users ADD COLUMN rest_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN rest_credit TEXT;      -- the last day that finished a pair, so no day pays twice
CREATE TABLE rest_days (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

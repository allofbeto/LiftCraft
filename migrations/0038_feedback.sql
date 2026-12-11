-- Feedback from beta testers (the button in the app) and the admin inbox for it.
-- The live database already has this table (it was created by hand), so everything here is IF NOT EXISTS
-- and this file only brings fresh databases (local dev) in line with it.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                    -- bug | idea | other
  message TEXT NOT NULL,
  page TEXT NOT NULL DEFAULT '',         -- the screen they were on, e.g. #/meals
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  done_at INTEGER,                       -- when the admin marked it done
  tags TEXT NOT NULL DEFAULT '[]'        -- JSON list, set by the admin
);
CREATE INDEX IF NOT EXISTS feedback_user ON feedback (user_id);

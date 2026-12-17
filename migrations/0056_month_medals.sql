-- Monthly medals already celebrated, so the full-screen celebration plays once per medal.
-- The medals themselves are still worked out from what was logged; this only remembers what was shown.
-- A row with trophy '_start' marks that the account has been looked at once: medals already earned
-- by then are recorded without a celebration.
CREATE TABLE month_medals (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL,       -- 2026-12
  trophy TEXT NOT NULL,      -- strength, cardio, nutrition, brain, habits
  tier INTEGER NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, month, trophy, tier)
);

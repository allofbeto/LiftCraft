-- The daily game: water, brain breaks saved to the account, and where each person's XP starts.

-- Glasses of water a day (Sizzle's hydration quest).
CREATE TABLE water_logs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  glasses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- Each solved brain break (Ember's quest). Used to be kept only on the phone.
CREATE TABLE puzzle_solves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  size INTEGER NOT NULL,
  seconds INTEGER NOT NULL,
  mistakes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_puzzle_solves_user ON puzzle_solves(user_id, day);

ALTER TABLE users ADD COLUMN game_start TEXT NOT NULL DEFAULT ''; -- first day that earns XP (everyone starts at Level 1)
ALTER TABLE users ADD COLUMN water_goal INTEGER NOT NULL DEFAULT 8; -- glasses a day
ALTER TABLE users ADD COLUMN level_seen INTEGER NOT NULL DEFAULT 1; -- the last level-up celebrated, on any device

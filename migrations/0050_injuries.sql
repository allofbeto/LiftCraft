-- An injury someone told the flames about. While one is open (healed_day is empty, or still ahead),
-- workouts leave out what it affects, every day counts for the streak, and each day earns an honorary
-- workout star. areas is a comma list (see AREAS in src/game.js). checked_day: the last day they were asked how it's going.
CREATE TABLE injuries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  areas TEXT NOT NULL,
  started_day TEXT NOT NULL,
  healed_day TEXT,
  checked_day TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_injuries_user ON injuries(user_id);

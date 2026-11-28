-- Each logged set is its own row, so it can be edited and counted reliably.
-- (Sets used to be text lines in day_notes. src/sets.js moves those lines in here.)
CREATE TABLE sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  day TEXT NOT NULL,          -- the lifter's local day, YYYY-MM-DD (same as day_notes)
  logged_at TEXT,             -- local wall-clock "YYYY-MM-DDTHH:MM:SS"; null when unknown
  weight REAL,                -- null = bodyweight
  unit TEXT NOT NULL DEFAULT 'lb',
  reps INTEGER,               -- null for left/right sets
  reps_left INTEGER,
  reps_right INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER
);
CREATE INDEX sets_exercise_day ON sets (exercise_id, day);
CREATE INDEX sets_user_day ON sets (user_id, day);

-- The old entries table was never used by the current app. Carry over anything in it, then drop it.
INSERT INTO sets (user_id, exercise_id, day, logged_at, weight, unit, reps, created_at)
  SELECT user_id, exercise_id, substr(logged_at, 1, 10), substr(logged_at, 1, 19), weight, unit, reps,
         CAST(unixepoch('subsec') * 1000 AS INTEGER)
  FROM entries;
DROP TABLE entries;

-- Which days each exercise was trained, and how many sets. A day with only a note
-- (no sets) still counts as trained, as one set.
CREATE VIEW exercise_days AS
  SELECT user_id, exercise_id, day, COUNT(*) AS sets FROM sets GROUP BY user_id, exercise_id, day
  UNION ALL
  SELECT n.user_id, n.exercise_id, n.day, 1 FROM day_notes n
  WHERE trim(n.note) <> '' AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.exercise_id = n.exercise_id AND s.day = n.day);

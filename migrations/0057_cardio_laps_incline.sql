-- Cardio sets can carry the laps taken during the run (each with an optional distance) and, for a treadmill, the incline.
ALTER TABLE sets ADD COLUMN incline REAL;   -- percent grade
ALTER TABLE sets ADD COLUMN laps TEXT;      -- JSON {"u":"mi","l":[[seconds, distance or null], ...]}

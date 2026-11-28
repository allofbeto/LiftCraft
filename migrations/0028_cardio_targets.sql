-- A cardio exercise's target, if it has one: a time, a distance, or both (0 = none).
ALTER TABLE exercises ADD COLUMN target_sec INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exercises ADD COLUMN target_distance REAL NOT NULL DEFAULT 0;
ALTER TABLE exercises ADD COLUMN target_unit TEXT NOT NULL DEFAULT ''; -- 'mi', 'km' or 'm', the target distance's unit

-- Which catalog exercise this one was picked from, for its pictures and form cues ('' = none).
ALTER TABLE exercises ADD COLUMN catalog_id TEXT NOT NULL DEFAULT '';

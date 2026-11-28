-- Target muscles picked for an exercise: comma-separated muscle ids (see MUSCLES in src/index.js).
-- Empty means work them out from the catalog match, the name, or the body group.
ALTER TABLE exercises ADD COLUMN muscles TEXT NOT NULL DEFAULT '';

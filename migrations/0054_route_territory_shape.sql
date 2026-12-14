-- The closed shape of a claimed territory (a simplified polygon), so it can be drawn exactly as it was run.
ALTER TABLE set_routes ADD COLUMN territory TEXT;

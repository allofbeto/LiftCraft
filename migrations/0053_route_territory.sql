-- A route that closes into a loop claims the ground inside it ("territory"). Only the area is kept (the shape is the route itself).
ALTER TABLE set_routes ADD COLUMN loop INTEGER NOT NULL DEFAULT 0;
ALTER TABLE set_routes ADD COLUMN area_m2 REAL NOT NULL DEFAULT 0;

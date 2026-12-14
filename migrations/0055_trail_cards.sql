-- Trail Cards: every GPS-tracked run is a collectible card. The route row carries the card's own details.
-- (Territory and puzzle data from earlier drafts are gone: nothing was ever deployed with them.)
ALTER TABLE set_routes DROP COLUMN loop;
ALTER TABLE set_routes DROP COLUMN area_m2;
ALTER TABLE set_routes DROP COLUMN territory;
ALTER TABLE set_routes ADD COLUMN card_no INTEGER;          -- the owner's sequential collection number; kept if the card is saved again
ALTER TABLE set_routes ADD COLUMN variants TEXT NOT NULL DEFAULT '';  -- comma list: daybreak, nightfall, endurance
ALTER TABLE set_routes ADD COLUMN custom_name TEXT;         -- the owner's own name; the recorded stats never change
ALTER TABLE set_routes ADD COLUMN place TEXT;               -- a location label the owner typed (no place names are looked up)
ALTER TABLE set_routes ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE set_routes ADD COLUMN started_at INTEGER;       -- ms
ALTER TABLE set_routes ADD COLUMN ended_at INTEGER;         -- ms
ALTER TABLE set_routes ADD COLUMN elapsed_sec INTEGER;
ALTER TABLE set_routes ADD COLUMN moving_sec INTEGER;
ALTER TABLE set_routes ADD COLUMN elev_gain REAL;           -- meters, when the phone reported altitude
ALTER TABLE set_routes ADD COLUMN splits TEXT;              -- JSON [[seconds, fraction of a mile or km], ...]
ALTER TABLE set_routes ADD COLUMN lat_g REAL;               -- general location only: start rounded to 0.1 degree (about 11 km)
ALTER TABLE set_routes ADD COLUMN lng_g REAL;
UPDATE set_routes SET card_no = (SELECT COUNT(*) FROM set_routes r2 WHERE r2.user_id = set_routes.user_id AND r2.set_id <= set_routes.set_id);
CREATE UNIQUE INDEX set_routes_card_no ON set_routes (user_id, card_no);

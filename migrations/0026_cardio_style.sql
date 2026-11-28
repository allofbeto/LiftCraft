-- How a cardio exercise is set up: its icon, whether it tracks distance, and the distance unit to start in.
ALTER TABLE exercises ADD COLUMN icon TEXT NOT NULL DEFAULT '';         -- one of CARDIO_ICONS, or '' for automatic
ALTER TABLE exercises ADD COLUMN tracks TEXT NOT NULL DEFAULT 'distance'; -- 'distance' (time and distance) or 'time'
ALTER TABLE exercises ADD COLUMN dist_unit TEXT NOT NULL DEFAULT '';    -- 'mi', 'km' or 'm'; '' follows the last entry

-- The number on the squad button: friends with something new since you last opened the squad.
ALTER TABLE users ADD COLUMN squad_seen_at INTEGER NOT NULL DEFAULT 0;
UPDATE users SET squad_seen_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000; -- start clean, not with weeks of old cards
-- 1 on the row of the person who was added (by someone entering their code), so they're told.
ALTER TABLE friendships ADD COLUMN added_me INTEGER NOT NULL DEFAULT 0;

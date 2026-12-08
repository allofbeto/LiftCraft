-- Which reaction a cheer is (fire, muscle, party, ...). Everyone still has one per feed item;
-- cheers from before this were all the flame.
ALTER TABLE cheers ADD COLUMN emote TEXT NOT NULL DEFAULT 'fire';
-- When someone last reacted, so the server can allow one every few seconds.
ALTER TABLE users ADD COLUMN cheered_at INTEGER NOT NULL DEFAULT 0;
-- For "what reactions have come in since I last looked".
CREATE INDEX idx_cheers_created ON cheers(created_at);

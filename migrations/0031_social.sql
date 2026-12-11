-- The squad zone, profile pictures and trophies.

-- A 6-character friend code (letters and digits that can't be misread), made the first time it's needed.
ALTER TABLE users ADD COLUMN friend_code TEXT;
CREATE UNIQUE INDEX idx_users_friend_code ON users(friend_code) WHERE friend_code IS NOT NULL;
ALTER TABLE users ADD COLUMN avatar_at INTEGER NOT NULL DEFAULT 0; -- when the profile picture last changed (0 = none)

-- Profile pictures, already resized in the app to a small square WebP or JPEG.
CREATE TABLE avatars (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Friends, one row each way.
CREATE TABLE friendships (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);

-- Milestones friends see: trophies, level-ups, finished guided workouts and challenges.
CREATE TABLE feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_feed_user ON feed(user_id, created_at);

-- Cheers on feed items. A day's training is "d:<public id>:<day>", a stored event "e:<id>".
CREATE TABLE cheers (
  item TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item, user_id)
);

-- Trophy medals earned: one row per trophy and tier (1 = bronze, 2 = silver, ...).
CREATE TABLE trophies (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trophy TEXT NOT NULL,
  tier INTEGER NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, trophy, tier)
);

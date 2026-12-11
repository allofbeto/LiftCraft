-- Platform news: posts an admin writes to introduce new features and fixes. A post shows on Home only
-- while it is live (not stopped, and not past its optional end time). news_seen remembers who has had
-- one opened for them, so it pops open once and then waits to be tapped.
CREATE TABLE news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  ends_at INTEGER,       -- optional: stops being broadcast by itself at this time
  stopped_at INTEGER     -- set when the admin stops the broadcast; clear it to broadcast again
);
CREATE TABLE news_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  news_id INTEGER NOT NULL REFERENCES news(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, news_id)
);

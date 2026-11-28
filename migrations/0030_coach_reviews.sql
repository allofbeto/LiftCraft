-- "Rate my routine": each review Blaze gave, for the daily limit and the export.
CREATE TABLE coach_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  review TEXT NOT NULL,      -- JSON: score, headline, strengths, fixes, cardio, source
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_coach_reviews_user ON coach_reviews(user_id, created_at);

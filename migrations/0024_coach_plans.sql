-- The AI Coach: a weekly training plan built from the chat with Blaze and Sizzle.
-- status: draft (built, not started) | active (the one the app follows) | ended.
-- answers and plan are JSON; see src/coach.js for their shape.
CREATE TABLE coach_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft',
  answers TEXT NOT NULL,
  plan TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ai', -- ai | template (the AI wasn't available)
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER
);
CREATE INDEX idx_coach_plans_user ON coach_plans(user_id, status);

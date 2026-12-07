-- The picture of the screen that goes with a piece of feedback. Kept apart so the admin list stays
-- light; it goes when its feedback does.
CREATE TABLE feedback_shots (
  feedback_id INTEGER PRIMARY KEY REFERENCES feedback(id) ON DELETE CASCADE,
  image TEXT NOT NULL                    -- a JPEG data: URL
);

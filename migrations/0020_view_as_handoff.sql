-- One-time codes that carry an admin's "view as user" from admin.torchrep.com to the app.
-- Only the SHA-256 of the code is stored. A code works once, for 60 seconds.
CREATE TABLE view_as_handoffs (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Background jobs (emails today, more later). Times are epoch milliseconds.
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',     -- cleared once the job finishes
  status TEXT NOT NULL DEFAULT 'pending', -- pending | running | done | failed | expired
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_at INTEGER NOT NULL,
  expires_at INTEGER,                     -- skip the job if it hasn't run by then
  locked_until INTEGER,                   -- a running job past this is presumed dead and retried
  last_error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX jobs_due ON jobs (status, run_at);

-- One row per reset link sent. Only the SHA-256 of the token is stored.
CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX password_resets_user ON password_resets (user_id, created_at);

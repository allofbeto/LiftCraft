-- Public account IDs, roles, suspension, activity tracking, audit log and rate limits.
-- Times are epoch milliseconds.

-- Each account gets a random UUID. It's the only account ID sent to browsers or used in
-- admin links and logs. The integer id stays internal.
ALTER TABLE users ADD COLUMN public_id TEXT;
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';      -- user | admin
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';  -- active | suspended
ALTER TABLE users ADD COLUMN status_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN last_active_at INTEGER;
ALTER TABLE users ADD COLUMN password_changed_at INTEGER;

-- Random version 4 UUIDs for existing accounts.
UPDATE users SET public_id = lower(
  hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
  substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))
) WHERE public_id IS NULL;
CREATE UNIQUE INDEX users_public_id ON users (public_id);

-- Which devices are signed in, and whether a session is an admin viewing as the user (read-only).
ALTER TABLE sessions ADD COLUMN created_at INTEGER;
ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER;
ALTER TABLE sessions ADD COLUMN user_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN impersonator_id INTEGER;
CREATE INDEX sessions_user ON sessions (user_id);

-- Security events and every admin action. Accounts are named by public_id only, with no
-- foreign keys, so entries survive account deletion without keeping profile data. Kept 1 year.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  actor_id TEXT,
  actor_role TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX audit_target ON audit_log (target_id, created_at);
CREATE INDEX audit_time ON audit_log (created_at);

-- One row per counted attempt (failed log-ins, reset requests). Cleared after a day.
CREATE TABLE throttles (
  key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX throttles_key ON throttles (key, created_at);

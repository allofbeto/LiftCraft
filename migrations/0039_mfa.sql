-- Two-step sign-in (authenticator app) for admin accounts.
-- mfa_secret is encrypted (AES-GCM) with the MFA_ENCRYPTION_KEY secret; it is NULL until the admin enrolls.
-- mfa_last_step is the last 30-second TOTP window accepted, so one code can't be used twice.
ALTER TABLE users ADD COLUMN mfa_secret TEXT;
ALTER TABLE users ADD COLUMN mfa_enabled_at INTEGER;
ALTER TABLE users ADD COLUMN mfa_last_step INTEGER NOT NULL DEFAULT 0;

-- When the session passed the second step. Admin sessions without it are treated as signed out,
-- which also signs out every admin session that exists when this ships.
ALTER TABLE sessions ADD COLUMN mfa_at INTEGER;

-- A password-checked sign-in waiting for its code (5 minutes). pending_secret is set while enrolling.
CREATE TABLE mfa_challenges (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pending_secret TEXT,
  admin_host INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

-- One-time recovery codes (stored as SHA-256 hashes).
CREATE TABLE mfa_recovery_codes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
);

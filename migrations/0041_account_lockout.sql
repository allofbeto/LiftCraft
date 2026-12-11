-- Account lockout after repeated wrong passwords. Times are epoch milliseconds.
-- failed_logins counts consecutive wrong passwords (reset by a good sign-in, a password reset,
-- an admin unlock, a lock expiring, or 24 hours without an attempt).
-- lock_count is how many times in a row the account has been locked; each lock lasts twice as
-- long as the one before (15 minutes up to 24 hours) until a good sign-in or password reset.
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN last_attempt_at INTEGER;
ALTER TABLE users ADD COLUMN locked_until INTEGER;
ALTER TABLE users ADD COLUMN lock_count INTEGER NOT NULL DEFAULT 0;

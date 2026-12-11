-- Approving beta testers in the admin panel. Approval issues a one-time code that's entered at
-- sign-up. Times are epoch milliseconds.
ALTER TABLE beta_testers ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'; -- pending | approved | declined
ALTER TABLE beta_testers ADD COLUMN code TEXT;              -- e.g. K7QM-3XPA; set on approval
ALTER TABLE beta_testers ADD COLUMN decided_at INTEGER;
ALTER TABLE beta_testers ADD COLUMN redeemed_at INTEGER;    -- when the code was used (or the account was marked directly)
ALTER TABLE beta_testers ADD COLUMN user_public_id TEXT;    -- the account it went to; no FK, so it survives deletion
CREATE UNIQUE INDEX beta_testers_code ON beta_testers (code);
CREATE INDEX beta_testers_status ON beta_testers (status, created_at);

-- Accounts that are beta testers, whether by code or set by an admin. NULL means not a tester.
ALTER TABLE users ADD COLUMN beta_since INTEGER;

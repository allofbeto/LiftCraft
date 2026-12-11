-- When each person agreed to the Terms and Conditions at sign-up. NULL for accounts made before the terms existed.
ALTER TABLE users ADD COLUMN terms_accepted_at INTEGER;

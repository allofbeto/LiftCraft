-- What the owner told someone when their feedback was resolved (optional): kept so it can be read again in the admin.
ALTER TABLE feedback ADD COLUMN reply_note TEXT;
ALTER TABLE feedback ADD COLUMN reply_topic TEXT;
ALTER TABLE feedback ADD COLUMN replied_at INTEGER;

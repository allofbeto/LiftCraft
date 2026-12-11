-- Beta tester applicants are on the waitlist too. Add the ones who applied before that rule.
INSERT INTO waitlist (email, first_name, last_name, created_at)
SELECT email, first_name, last_name, created_at FROM beta_testers WHERE true
ON CONFLICT(email) DO NOTHING;

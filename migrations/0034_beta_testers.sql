-- Beta tester applications from the marketing site's footer form. Each one is also emailed to WAITLIST_TO.
CREATE TABLE beta_testers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  device TEXT NOT NULL,          -- iphone | android
  training TEXT,                 -- new | some | regular | daily (optional)
  note TEXT,                     -- optional free text, up to 500 characters
  created_at INTEGER NOT NULL
);

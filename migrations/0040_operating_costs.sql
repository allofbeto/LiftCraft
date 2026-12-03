-- What it costs to run TorchRep besides the AI calls (hosting, email, domains...), typed in by an
-- admin. The admin panel adds them to the AI cost it records itself.
CREATE TABLE operating_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  period TEXT NOT NULL DEFAULT 'month', -- month | year
  created_at INTEGER NOT NULL
);

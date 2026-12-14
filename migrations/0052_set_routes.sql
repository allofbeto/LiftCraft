-- GPS routes for outdoor cardio. Private to the owner: no one else (squad, admin, coaches) ever reads this table.
-- Only a trimmed, simplified polyline is kept (the first and last stretch are cut so a route never shows where someone lives),
-- with no per-point times. Deleting the set (or the account) deletes the route.
CREATE TABLE set_routes (
  set_id INTEGER PRIMARY KEY REFERENCES sets(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points TEXT NOT NULL,        -- JSON [[lat,lng],...], 5 decimals
  point_count INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX set_routes_user ON set_routes (user_id);

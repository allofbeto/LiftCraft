-- The rest actually taken before a set, from a guided workout: from the rest starting to the lifter
-- saying they're ready ("Start set", "Skip rest"…). NULL when it wasn't tracked.
ALTER TABLE sets ADD COLUMN rest_sec INTEGER;

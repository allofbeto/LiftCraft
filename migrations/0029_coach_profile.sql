-- What the squad chat learned, kept whether or not a plan gets built: the goal and experience,
-- Spark's weekly cardio target and favorite kinds, and whether Ember offers brain breaks on rests.
ALTER TABLE users ADD COLUMN coach_profile TEXT NOT NULL DEFAULT '{}';

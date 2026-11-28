-- Torch Squad settings, per account so they follow the user across devices.
ALTER TABLE users ADD COLUMN squad_reactions TEXT NOT NULL DEFAULT 'full'; -- full | big | off
ALTER TABLE users ADD COLUMN squad_meal_nudge INTEGER NOT NULL DEFAULT 0;  -- Sizzle's "did you eat?" (opt-in)
ALTER TABLE users ADD COLUMN training_days INTEGER NOT NULL DEFAULT 3;     -- Blaze's weekly goal, 1 to 7

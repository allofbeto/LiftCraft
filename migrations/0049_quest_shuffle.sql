-- Why a workout quest was shuffled and what took its place:
--   reason: 'swap' (older swaps), 'injury' (nothing fitness-related), 'switch' (just changing things up)
--   mode:   for a switch, 'day' (another day of their plan) or 'random' (a surprise quest)
ALTER TABLE quest_swaps ADD COLUMN reason TEXT NOT NULL DEFAULT 'swap';
ALTER TABLE quest_swaps ADD COLUMN mode TEXT;
ALTER TABLE quest_swaps ADD COLUMN plan_weekday INTEGER;
ALTER TABLE quest_swaps ADD COLUMN seed INTEGER NOT NULL DEFAULT 0;

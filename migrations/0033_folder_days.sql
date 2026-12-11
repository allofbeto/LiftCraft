-- A folder's weekly schedule: the weekdays it repeats on, as "1,4" (0 = Sunday). Empty = no schedule.
-- Starting a squad plan makes one folder per training day with its weekday set here.
ALTER TABLE folders ADD COLUMN weekdays TEXT NOT NULL DEFAULT '';

-- Cardio: an exercise is strength (weight x reps) or cardio (time and distance).
ALTER TABLE exercises ADD COLUMN kind TEXT NOT NULL DEFAULT 'strength'; -- strength | cardio

-- Exercises already added from the catalog's Cardio category.
UPDATE exercises SET kind = 'cardio' WHERE catalog_id IN (
  'Bicycling',
  'Bicycling_Stationary',
  'Elliptical_Trainer',
  'Jogging_Treadmill',
  'Prowler_Sprint',
  'Recumbent_Bike',
  'Rope_Jumping',
  'Rowing_Stationary',
  'Running_Treadmill',
  'Skating',
  'Stairmaster',
  'Step_Mill',
  'Trail_Running_Walking',
  'Walking_Treadmill'
);

-- A cardio entry: how long, and optionally how far. Strength sets leave these empty.
ALTER TABLE sets ADD COLUMN duration_sec INTEGER;
ALTER TABLE sets ADD COLUMN distance REAL;
ALTER TABLE sets ADD COLUMN distance_unit TEXT; -- mi | m | km

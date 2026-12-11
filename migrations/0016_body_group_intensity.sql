-- Where an exercise works (one of a fixed set of body groups) and how hard it is, so training focus can be summed up.
ALTER TABLE exercises ADD COLUMN body_group TEXT NOT NULL DEFAULT '';
ALTER TABLE exercises ADD COLUMN intensity TEXT NOT NULL DEFAULT '';

-- Fill in the body group where the muscle already says it.
UPDATE exercises SET body_group = CASE lower(trim(muscle))
  WHEN 'chest' THEN 'Chest' WHEN 'pecs' THEN 'Chest'
  WHEN 'back' THEN 'Back' WHEN 'lats' THEN 'Back' WHEN 'middle back' THEN 'Back' WHEN 'upper back' THEN 'Back' WHEN 'lower back' THEN 'Back' WHEN 'traps' THEN 'Back'
  WHEN 'shoulders' THEN 'Shoulders' WHEN 'delts' THEN 'Shoulders' WHEN 'neck' THEN 'Shoulders'
  WHEN 'arms' THEN 'Arms' WHEN 'biceps' THEN 'Arms' WHEN 'triceps' THEN 'Arms' WHEN 'forearms' THEN 'Arms' WHEN 'upper arms' THEN 'Arms'
  WHEN 'core' THEN 'Core' WHEN 'abs' THEN 'Core' WHEN 'abdominals' THEN 'Core' WHEN 'obliques' THEN 'Core' WHEN 'waist' THEN 'Core'
  WHEN 'legs' THEN 'Legs' WHEN 'quads' THEN 'Legs' WHEN 'quadriceps' THEN 'Legs' WHEN 'hamstrings' THEN 'Legs' WHEN 'calves' THEN 'Legs'
    WHEN 'adductors' THEN 'Legs' WHEN 'abductors' THEN 'Legs' WHEN 'upper legs' THEN 'Legs' WHEN 'lower legs' THEN 'Legs'
  WHEN 'glutes' THEN 'Glutes'
  WHEN 'full body' THEN 'Full body'
  ELSE '' END
WHERE body_group = '';

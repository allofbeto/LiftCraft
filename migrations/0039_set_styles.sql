-- How a strength exercise is logged, and what each of its sets is.
--   weight    weight x reps (what everything was until now)
--   reps      reps, with weight only if some is added (sit-ups, push-ups, pull-ups)
--   hold      a time held, with weight only if some is added (planks, wall sits)
--   assisted  reps with the help weight; less help is better
ALTER TABLE exercises ADD COLUMN measure TEXT NOT NULL DEFAULT 'weight';

-- Kept on the set too, so changing an exercise's type never changes what an old set meant.
-- '' = a plain set (or cardio), 'hold' = duration_sec held, 'assisted' = weight is the help.
ALTER TABLE sets ADD COLUMN style TEXT NOT NULL DEFAULT '';

-- Switch the obvious ones, only where nothing logged would be read differently.
-- Holds and assisted moves: only exercises with no sets yet.
UPDATE exercises SET measure = 'hold'
WHERE kind = 'strength'
  AND (lower(name) LIKE '%plank%' OR lower(name) LIKE '%wall sit%' OR lower(name) LIKE '%dead hang%'
    OR lower(name) LIKE '%side bridge%' OR lower(name) LIKE '%hollow hold%' OR lower(name) LIKE '%l-sit%')
  AND lower(name) NOT LIKE '%push%up%'
  AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.exercise_id = exercises.id);

UPDATE exercises SET measure = 'assisted'
WHERE kind = 'strength' AND lower(name) LIKE '%assisted%' AND lower(name) NOT LIKE '%band%'
  AND (lower(name) LIKE '%pull%up%' OR lower(name) LIKE '%chin%' OR lower(name) LIKE '%dip%')
  AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.exercise_id = exercises.id);

-- Bodyweight reps: only exercises that have never had a weight logged.
UPDATE exercises SET measure = 'reps'
WHERE kind = 'strength' AND measure = 'weight'
  AND (lower(name) LIKE '%sit up%' OR lower(name) LIKE '%sit-up%' OR lower(name) LIKE '%situp%' OR lower(name) LIKE '%crunch%'
    OR lower(name) LIKE '%push up%' OR lower(name) LIKE '%push-up%' OR lower(name) LIKE '%pushup%'
    OR lower(name) LIKE '%pull up%' OR lower(name) LIKE '%pull-up%' OR lower(name) LIKE '%pullup%'
    OR lower(name) LIKE '%chin up%' OR lower(name) LIKE '%chin-up%' OR lower(name) LIKE '%chinup%'
    OR lower(name) LIKE '%burpee%' OR lower(name) LIKE '%leg raise%' OR lower(name) LIKE '%superman%'
    OR lower(name) LIKE '%mountain climber%' OR lower(name) LIKE '%jumping jack%')
  AND lower(name) NOT LIKE '%cable%' AND lower(name) NOT LIKE '%machine%' AND lower(name) NOT LIKE '%weighted%'
  AND lower(name) NOT LIKE '%barbell%' AND lower(name) NOT LIKE '%dumbbell%' AND lower(name) NOT LIKE '%assisted%'
  AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.exercise_id = exercises.id AND s.weight IS NOT NULL);

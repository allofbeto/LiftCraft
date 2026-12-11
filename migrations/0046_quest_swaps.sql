-- A day whose workout quest was swapped for another (an injury, a day off the plan): the quests drop
-- the workout and the streak counts the day like one with no plan.
CREATE TABLE quest_swaps (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

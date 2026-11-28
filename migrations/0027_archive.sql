-- Archived exercises: out of the lists and pickers, with everything logged kept (restore any time).
ALTER TABLE exercises ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;

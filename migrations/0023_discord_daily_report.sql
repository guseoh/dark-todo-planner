ALTER TABLE planner_settings ADD COLUMN reminder_send_minute INTEGER NOT NULL DEFAULT 1260;
ALTER TABLE planner_settings ADD COLUMN reminder_send_empty INTEGER NOT NULL DEFAULT 0;

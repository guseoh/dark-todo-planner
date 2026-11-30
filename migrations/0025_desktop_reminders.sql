ALTER TABLE todo_reminders ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'DISCORD'
  CHECK (delivery_mode IN ('DISCORD', 'DESKTOP', 'BOTH'));

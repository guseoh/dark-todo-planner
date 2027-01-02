CREATE TABLE external_calendars (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  host TEXT NOT NULL,
  url_sealed TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX external_calendars_user_idx ON external_calendars (user_id, created_at);

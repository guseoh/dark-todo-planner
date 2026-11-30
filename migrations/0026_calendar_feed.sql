CREATE TABLE user_calendar_feeds (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  include_time_entries INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  rotated_at TEXT NOT NULL
);

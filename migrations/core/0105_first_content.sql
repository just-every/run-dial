-- One durable installer receipt. Keep it even if the owner deletes the starter content.
CREATE TABLE dial_first_content (
  id TEXT PRIMARY KEY NOT NULL,
  singleton_key TEXT NOT NULL UNIQUE CHECK (singleton_key = 'default'),
  profile_id TEXT NOT NULL,
  event_count INTEGER NOT NULL CHECK (event_count >= 0),
  published_count INTEGER NOT NULL CHECK (published_count BETWEEN 0 AND event_count),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

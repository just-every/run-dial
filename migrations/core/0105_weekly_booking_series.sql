CREATE TABLE booking_series_members (
  booking_id TEXT NOT NULL PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  series_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 24),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (series_id, position)
);

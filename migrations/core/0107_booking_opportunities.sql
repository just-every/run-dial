-- An administrator pins the upstream namespace when registering a machine app.
-- Existing grants have neither this permission nor an installation.
ALTER TABLE api_oauth_applications ADD COLUMN opportunity_installation_id TEXT;

-- Historical machine identity survives revocation. No secret, contact or URL.
CREATE TABLE booking_opportunities (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  installation_id TEXT NOT NULL,
  opportunity_id TEXT,
  application_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  request_hash TEXT NOT NULL UNIQUE,
  UNIQUE (booking_id, revision)
);

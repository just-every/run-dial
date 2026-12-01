-- Keep route booking authority and its redirect snapshot with the
-- installation-local submission capability, outside portable history.
ALTER TABLE routing_capabilities ADD COLUMN booking_handoff_hash TEXT;
ALTER TABLE routing_capabilities ADD COLUMN booking_handoff_expires_at TEXT;
ALTER TABLE routing_capabilities ADD COLUMN booking_redirect_json TEXT;
CREATE UNIQUE INDEX routing_booking_handoff_idx ON routing_capabilities(booking_handoff_hash)
 WHERE booking_handoff_hash IS NOT NULL;

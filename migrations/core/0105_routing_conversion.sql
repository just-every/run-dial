-- Historical matches predate booking attribution and cannot be classified.
ALTER TABLE routing_submissions ADD COLUMN conversion_tracked INTEGER NOT NULL DEFAULT 0 CHECK (conversion_tracked IN (0, 1));
ALTER TABLE routing_submissions ADD COLUMN source TEXT;
ALTER TABLE routing_submissions ADD COLUMN booked_at TEXT;
ALTER TABLE routing_submissions ADD COLUMN booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL;
CREATE INDEX routing_submissions_report_idx ON routing_submissions(host_id, created_at);
CREATE INDEX routing_submissions_booking_idx ON routing_submissions(booking_id) WHERE booking_id IS NOT NULL;

ALTER TABLE booking_nonces ADD COLUMN routing_submission_id TEXT REFERENCES routing_submissions(id) ON DELETE SET NULL;

-- A closed poll can keep its winning time even after the booking is erased.
ALTER TABLE meeting_polls ADD COLUMN booked_candidate_id TEXT REFERENCES poll_candidates(id) ON DELETE SET NULL;
ALTER TABLE meeting_polls ADD COLUMN booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX meeting_polls_booking_idx ON meeting_polls(booking_id) WHERE booking_id IS NOT NULL;

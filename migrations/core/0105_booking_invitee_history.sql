-- Keep per-invitee brief reads independent of the total workspace booking count.
CREATE INDEX booking_invitee_history_idx ON bookings(invitee_email_folded);

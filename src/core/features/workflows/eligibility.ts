// Move-in bookings keep their source creation time, which can be later than enablement.
// A released reschedule request frees the old occurrence before there is a replacement.
export const workflowBookingEligible = `
  b.created_at>=r.enabled_at AND b.created_at>=r.created_at
  AND b.state IN ('confirmed','rescheduled')
  AND (r.delay_minutes IS NULL OR (b.imported=0 AND o.blocks_time=1))`;

// Shared by the scheduler's reads and writes and the outbox's final send check.
// A BOOK-011 mark belongs to the occurrence recorded in its history entry.
export const workflowDue = `
  (r.delay_minutes IS NULL OR (
    o.end_at <= strftime('%Y-%m-%dT%H:%M:%fZ', clock.now, printf('-%d minutes', r.delay_minutes))
    AND (r.requires_attendance=0 OR EXISTS (
      SELECT 1 FROM booking_attendance a JOIN booking_history h
        ON h.booking_id=a.booking_id AND h.created_at=a.marked_at AND h.actor_id=a.marked_by_operator_id
      WHERE a.booking_id=b.id AND a.status='attended' AND h.occurrence_id=o.id
        AND h.action='attendance_marked' AND h.reason='attended'
    ))
  ))`;

-- Preserve already offered seats when a host edits an enabled waitlist's capacity.
CREATE TRIGGER group_waitlist_capacity_reduction
BEFORE UPDATE OF group_capacity ON event_types
WHEN NEW.group_waitlist_enabled=1 AND NEW.group_capacity<OLD.group_capacity
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM (
      SELECT w.start_at,w.end_at FROM active_group_waitlist w
        WHERE w.event_type_id=OLD.id AND w.state='offered'
      UNION ALL
      SELECT o.start_at,o.end_at FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id
        WHERE b.event_type_id=OLD.id AND b.state IN ('confirmed','rescheduled') AND o.is_current=1 AND o.blocks_time=1
    ) GROUP BY start_at,end_at HAVING count(*)>NEW.group_capacity
  ) THEN RAISE(ABORT,'group_capacity_conflict') END;
END;

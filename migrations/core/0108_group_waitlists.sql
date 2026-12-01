ALTER TABLE event_types ADD COLUMN group_waitlist_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (group_waitlist_enabled IN (0,1) AND (group_waitlist_enabled=0 OR group_capacity IS NOT NULL));

CREATE TABLE group_waitlist_entries (
  id TEXT PRIMARY KEY,
  event_type_id TEXT NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  occupied_start_at TEXT NOT NULL,
  occupied_end_at TEXT NOT NULL,
  email TEXT NOT NULL,
  timezone TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','offered','claimed','closed')),
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX group_waitlist_live_email ON group_waitlist_entries(event_type_id,start_at,email)
  WHERE state IN ('waiting','offered');
CREATE INDEX group_waitlist_slot ON group_waitlist_entries(event_type_id,start_at,created_at) WHERE state IN ('waiting','offered');
CREATE INDEX group_waitlist_email ON group_waitlist_entries(email);
ALTER TABLE booking_nonces ADD COLUMN group_waitlist_entry_id TEXT REFERENCES group_waitlist_entries(id) ON DELETE CASCADE;
CREATE INDEX booking_nonce_waitlist ON booking_nonces(group_waitlist_entry_id) WHERE group_waitlist_entry_id IS NOT NULL;

CREATE VIEW active_group_waitlist AS
  SELECT w.*,w.rowid AS enqueue_order FROM group_waitlist_entries w JOIN event_types e ON e.id=w.event_type_id
  WHERE e.status='published' AND e.group_waitlist_enabled=1 AND e.request_only=0
    AND w.start_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','+'||e.minimum_notice_minutes||' minutes')
    AND w.end_at=strftime('%Y-%m-%dT%H:%M:%fZ',w.start_at,'+'||e.duration_minutes||' minutes')
    AND w.occupied_start_at=strftime('%Y-%m-%dT%H:%M:%fZ',w.start_at,'-'||e.before_buffer_minutes||' minutes')
    AND w.occupied_end_at=strftime('%Y-%m-%dT%H:%M:%fZ',w.end_at,'+'||e.after_buffer_minutes||' minutes')
    AND (w.state='waiting' OR (w.state='offered' AND w.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')))
    AND NOT EXISTS (SELECT 1 FROM calendar_connections WHERE status<>'disconnected')
    AND NOT EXISTS (SELECT 1 FROM person_erasure_locks p WHERE p.email=w.email)
    AND NOT EXISTS (SELECT 1 FROM blocked_address_rules r WHERE (r.kind='email' AND r.value=w.email)
      OR (r.kind='domain' AND r.value=substr(w.email,instr(w.email,'@')+1)));

CREATE TRIGGER group_waitlist_close_after_event_change
AFTER UPDATE OF status,request_only,group_waitlist_enabled,duration_minutes,before_buffer_minutes,after_buffer_minutes ON event_types
WHEN OLD.group_waitlist_enabled=1 AND (NEW.group_waitlist_enabled=0 OR NEW.status<>'published' OR NEW.request_only=1
  OR NEW.duration_minutes<>OLD.duration_minutes OR NEW.before_buffer_minutes<>OLD.before_buffer_minutes OR NEW.after_buffer_minutes<>OLD.after_buffer_minutes)
BEGIN
  UPDATE group_waitlist_entries SET state='closed',updated_at=NEW.updated_at
    WHERE event_type_id=NEW.id AND state IN ('waiting','offered');
END;

-- A booking uses up its invitee's queue entry, even when the seat was booked
-- from an unreserved surplus or by the operator. This commits with the seat.
CREATE TRIGGER group_waitlist_claim_after_booking
AFTER UPDATE OF current_occurrence_id ON bookings
WHEN NEW.current_occurrence_id IS NOT NULL AND NEW.current_occurrence_id IS NOT OLD.current_occurrence_id
  AND NEW.state IN ('confirmed','rescheduled')
BEGIN
  UPDATE group_waitlist_entries SET state='claimed',updated_at=NEW.updated_at
    WHERE event_type_id=NEW.event_type_id AND email=NEW.invitee_email_folded AND state IN ('waiting','offered')
      AND start_at=(SELECT start_at FROM booking_occurrences WHERE id=NEW.current_occurrence_id);
END;

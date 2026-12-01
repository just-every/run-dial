-- Existing events keep their single-host scheduling and existing receipts keep their URL.
ALTER TABLE event_types ADD COLUMN round_robin_json TEXT CHECK (round_robin_json IS NULL OR json_valid(round_robin_json));
ALTER TABLE event_types ADD COLUMN round_robin_sequence INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN round_robin_public_host_id TEXT;

CREATE INDEX bookings_round_robin_window_idx ON bookings(event_type_id, calendar_free_host_id, created_at);

-- The earlier host migration already guards each event's and booking's assigned host.
CREATE TRIGGER booking_round_robin_host_insert BEFORE INSERT ON bookings
WHEN NEW.round_robin_public_host_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM calendar_free_hosts WHERE id=NEW.round_robin_public_host_id)
BEGIN SELECT RAISE(ABORT, 'scheduling_host_missing'); END;

CREATE TRIGGER booking_round_robin_host_update BEFORE UPDATE OF round_robin_public_host_id ON bookings
WHEN NEW.round_robin_public_host_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM calendar_free_hosts WHERE id=NEW.round_robin_public_host_id)
BEGIN SELECT RAISE(ABORT, 'scheduling_host_missing'); END;

CREATE TRIGGER calendar_free_host_round_robin_in_use BEFORE DELETE ON calendar_free_hosts
WHEN EXISTS (SELECT 1 FROM bookings WHERE round_robin_public_host_id=OLD.id)
  OR EXISTS (SELECT 1 FROM event_types e, json_each(e.round_robin_json, '$.hosts') member WHERE json_extract(member.value, '$.hostId')=OLD.id)
BEGIN SELECT RAISE(ABORT, 'scheduling_host_in_use'); END;

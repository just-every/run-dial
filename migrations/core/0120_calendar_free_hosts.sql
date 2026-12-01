-- The primary profile and its existing links and bookings keep their identity.
CREATE TABLE calendar_free_hosts (
  id TEXT PRIMARY KEY NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  biography TEXT NOT NULL,
  timezone TEXT NOT NULL,
  schedule_id TEXT NOT NULL UNIQUE REFERENCES availability_schedules(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TRIGGER calendar_free_host_handle_insert BEFORE INSERT ON calendar_free_hosts
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'host_handle_taken'); END;

CREATE TRIGGER calendar_free_host_handle_update BEFORE UPDATE OF handle ON calendar_free_hosts
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'host_handle_taken'); END;

CREATE TRIGGER primary_host_handle_insert BEFORE INSERT ON host_profiles
WHEN EXISTS (SELECT 1 FROM calendar_free_hosts WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'host_handle_taken'); END;

CREATE TRIGGER primary_host_handle_update BEFORE UPDATE OF handle ON host_profiles
WHEN EXISTS (SELECT 1 FROM calendar_free_hosts WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'host_handle_taken'); END;

-- A pre-host archive cannot include the host table in Base's explicit row
-- upgrade. Use triggers for these two references so that archive can restore
-- its primary-host rows. Dial separately validates staged archive references.
ALTER TABLE event_types ADD COLUMN calendar_free_host_id TEXT;
ALTER TABLE bookings ADD COLUMN calendar_free_host_id TEXT;

CREATE TRIGGER event_type_calendar_free_host_insert BEFORE INSERT ON event_types
WHEN NEW.calendar_free_host_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM calendar_free_hosts WHERE id=NEW.calendar_free_host_id)
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_missing'); END;

CREATE TRIGGER event_type_calendar_free_host_update BEFORE UPDATE OF calendar_free_host_id ON event_types
WHEN NEW.calendar_free_host_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM calendar_free_hosts WHERE id=NEW.calendar_free_host_id)
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_missing'); END;

CREATE TRIGGER booking_calendar_free_host_insert BEFORE INSERT ON bookings
WHEN NEW.calendar_free_host_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM calendar_free_hosts WHERE id=NEW.calendar_free_host_id)
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_missing'); END;

CREATE TRIGGER booking_calendar_free_host_update BEFORE UPDATE OF calendar_free_host_id ON bookings
WHEN NEW.calendar_free_host_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM calendar_free_hosts WHERE id=NEW.calendar_free_host_id)
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_missing'); END;

CREATE TRIGGER calendar_free_host_delete BEFORE DELETE ON calendar_free_hosts
WHEN EXISTS (SELECT 1 FROM event_types WHERE calendar_free_host_id=OLD.id)
  OR EXISTS (SELECT 1 FROM bookings WHERE calendar_free_host_id=OLD.id)
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_in_use'); END;

CREATE TRIGGER calendar_free_host_id_update BEFORE UPDATE OF id ON calendar_free_hosts
WHEN OLD.id IS NOT NEW.id
BEGIN SELECT RAISE(ABORT, 'calendar_free_host_id_immutable'); END;

CREATE INDEX event_types_calendar_free_host_idx ON event_types(calendar_free_host_id);
CREATE INDEX bookings_calendar_free_host_idx ON bookings(calendar_free_host_id);

CREATE VIEW scheduling_host_profiles AS
  SELECT id, handle, name, title, biography, timezone, created_at, updated_at,
    avatar_key, avatar_content_type, NULL AS calendar_free_host_id
  FROM host_profiles
  UNION ALL
  SELECT id, handle, name, title, biography, timezone, created_at, updated_at,
    NULL, NULL, id
  FROM calendar_free_hosts;

-- Copy reports track the current public URL and profile. A profile change affects only its own events.
DROP TRIGGER host_link_copy_profile_changed;
DROP TRIGGER host_link_copy_profile_deleted;

CREATE TRIGGER host_link_copy_profile_changed AFTER UPDATE OF handle, name, timezone ON host_profiles
WHEN OLD.handle IS NOT NEW.handle OR OLD.name IS NOT NEW.name OR OLD.timezone IS NOT NEW.timezone
BEGIN
  DELETE FROM host_link_copy_reports WHERE event_type_id IN (SELECT id FROM event_types WHERE calendar_free_host_id IS NULL);
END;

CREATE TRIGGER host_link_copy_profile_deleted AFTER DELETE ON host_profiles
BEGIN
  DELETE FROM host_link_copy_reports WHERE event_type_id IN (SELECT id FROM event_types WHERE calendar_free_host_id IS NULL);
END;

CREATE TRIGGER host_link_copy_calendar_free_host_changed AFTER UPDATE OF handle, name, timezone ON calendar_free_hosts
WHEN OLD.handle IS NOT NEW.handle OR OLD.name IS NOT NEW.name OR OLD.timezone IS NOT NEW.timezone
BEGIN
  DELETE FROM host_link_copy_reports WHERE event_type_id IN (SELECT id FROM event_types WHERE calendar_free_host_id IS NEW.id);
END;

-- Add CalDAV and bind its managed calendars to the approved account.
CREATE TABLE calendar_connections_caldav (
  singleton_key TEXT PRIMARY KEY NOT NULL CHECK (singleton_key = 'default'),
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'caldav')),
  status TEXT NOT NULL CHECK (status IN ('disconnected', 'healthy', 'unhealthy')),
  authorised_by_operator_id TEXT,
  account_email TEXT,
  access_token_ciphertext TEXT,
  refresh_token_ciphertext TEXT,
  access_token_expires_at TEXT,
  sync_cursor TEXT,
  channel_id TEXT,
  channel_resource_id TEXT,
  channel_expires_at TEXT,
  last_checked_at TEXT,
  last_successful_read_at TEXT,
  unhealthy_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  account_key TEXT
);
INSERT INTO calendar_connections_caldav SELECT calendar_connections.*, NULL FROM calendar_connections;
-- Recreate the dependent group-capacity triggers around the table replacement.
DROP TRIGGER group_configuration_insert;
DROP TRIGGER group_configuration_update;
DROP TABLE calendar_connections;
ALTER TABLE calendar_connections_caldav RENAME TO calendar_connections;

CREATE TRIGGER group_configuration_insert BEFORE INSERT ON event_types
WHEN NEW.group_capacity IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.approval_required=1 THEN RAISE(ABORT,'group_approval_unsupported') END;
  SELECT CASE WHEN NEW.guest_limit>0 THEN RAISE(ABORT,'group_guest_unsupported') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM calendar_connections WHERE status<>'disconnected') THEN RAISE(ABORT,'group_calendar_unsupported') END;
  SELECT CASE WHEN NEW.location_type NOT IN ('fixed_link','in_person','custom','phone')
    OR (NEW.locations_json IS NOT NULL AND (json_array_length(NEW.locations_json)<>1 OR json_extract(NEW.locations_json,'$[0].type') NOT IN ('fixed_link','in_person','custom','phone')))
    OR json_array_length(NEW.duration_options_json)<>1 THEN RAISE(ABORT,'group_configuration_unsupported') END;
END;

CREATE TRIGGER group_configuration_update BEFORE UPDATE OF group_capacity,approval_required,guest_limit,duration_minutes,duration_options_json,before_buffer_minutes,after_buffer_minutes,location_type,location_value,locations_json ON event_types
WHEN NEW.group_capacity IS NOT NULL
BEGIN
  SELECT CASE WHEN NEW.approval_required=1 THEN RAISE(ABORT,'group_approval_unsupported') END;
  SELECT CASE WHEN NEW.guest_limit>0 THEN RAISE(ABORT,'group_guest_unsupported') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM calendar_connections WHERE status<>'disconnected') THEN RAISE(ABORT,'group_calendar_unsupported') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id=NEW.id)
    OR EXISTS (SELECT 1 FROM event_type_payment_terms WHERE event_type_id=NEW.id AND (deposit_kind<>'none' OR late_cancel_fee_cents>0 OR no_show_fee_cents>0)) THEN RAISE(ABORT,'group_payment_unsupported') END;
  SELECT CASE WHEN NEW.location_type NOT IN ('fixed_link','in_person','custom','phone')
    OR (NEW.locations_json IS NOT NULL AND (json_array_length(NEW.locations_json)<>1 OR json_extract(NEW.locations_json,'$[0].type') NOT IN ('fixed_link','in_person','custom','phone')))
    OR json_array_length(NEW.duration_options_json)<>1 THEN RAISE(ABORT,'group_configuration_unsupported') END;
  SELECT CASE WHEN OLD.group_capacity IS NOT NULL
    AND (NEW.duration_minutes<>OLD.duration_minutes OR NEW.duration_options_json<>OLD.duration_options_json
      OR NEW.before_buffer_minutes<>OLD.before_buffer_minutes OR NEW.after_buffer_minutes<>OLD.after_buffer_minutes
      OR NEW.location_type<>OLD.location_type OR NEW.location_value<>OLD.location_value OR NEW.locations_json IS NOT OLD.locations_json)
    AND EXISTS (SELECT 1 FROM bookings b JOIN booking_occurrences o ON o.booking_id=b.id WHERE b.event_type_id=OLD.id AND b.state IN ('confirmed','rescheduled') AND o.is_current=1 AND o.blocks_time=1)
    THEN RAISE(ABORT,'group_capacity_conflict') END;
END;

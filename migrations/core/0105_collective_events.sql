-- Calendar-free hosts belong to this installation and can serve on several teams.
CREATE TABLE collective_hosts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL,
  windows_json TEXT NOT NULL CHECK (json_valid(windows_json) AND json_type(windows_json) = 'array'),
  revision TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE collective_events (
  id TEXT PRIMARY KEY NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  team_id TEXT NOT NULL,
  required_hosts_json TEXT NOT NULL CHECK (json_valid(required_hosts_json) AND json_type(required_hosts_json) = 'array'),
  optional_hosts_json TEXT NOT NULL CHECK (json_valid(optional_hosts_json) AND json_type(optional_hosts_json) = 'array'),
  minimum_optional INTEGER NOT NULL CHECK (minimum_optional BETWEEN 0 AND 9),
  revision TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (team_id, id) REFERENCES team_event_types(team_id, event_type_id) ON DELETE CASCADE
);

-- Membership stays with the booking through every move. The current occurrence
-- and booking state determine whether its hosts are still claimed.
CREATE TABLE collective_booking_hosts (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  host_id TEXT NOT NULL REFERENCES collective_hosts(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (booking_id, host_id)
);

CREATE INDEX collective_booking_hosts_host_idx ON collective_booking_hosts(host_id, booking_id);

-- Keep the supported configuration intact when other settings editors write.
CREATE TRIGGER collective_event_settings BEFORE UPDATE ON event_types
WHEN EXISTS (SELECT 1 FROM collective_events WHERE id = OLD.id)
  AND (NEW.group_capacity IS NOT NULL OR NEW.approval_required = 1 OR NEW.request_only = 1
    OR NEW.location_type = 'google_meet'
    OR EXISTS (SELECT 1 FROM json_each(NEW.locations_json) WHERE json_extract(value, '$.type') = 'google_meet'))
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_price_insert BEFORE INSERT ON event_type_prices
WHEN EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_price_update BEFORE UPDATE ON event_type_prices
WHEN EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_terms_insert BEFORE INSERT ON event_type_payment_terms
WHEN (NEW.deposit_kind <> 'none' OR NEW.late_cancel_fee_cents > 0 OR NEW.no_show_fee_cents > 0)
  AND EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_terms_update BEFORE UPDATE ON event_type_payment_terms
WHEN (NEW.deposit_kind <> 'none' OR NEW.late_cancel_fee_cents > 0 OR NEW.no_show_fee_cents > 0)
  AND EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_no_private_link BEFORE INSERT ON booking_links
WHEN EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

CREATE TRIGGER collective_no_poll BEFORE INSERT ON meeting_polls
WHEN EXISTS (SELECT 1 FROM collective_events WHERE id = NEW.event_type_id)
BEGIN SELECT RAISE(ABORT, 'collective_configuration_unsupported'); END;

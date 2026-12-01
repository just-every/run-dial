-- Existing events keep their single-host scheduling and existing receipts keep their URL.
ALTER TABLE event_types ADD COLUMN round_robin_json TEXT CHECK (round_robin_json IS NULL OR json_valid(round_robin_json));
ALTER TABLE event_types ADD COLUMN round_robin_sequence INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN round_robin_public_host_id TEXT REFERENCES calendar_free_hosts(id);

CREATE INDEX bookings_round_robin_window_idx ON bookings(event_type_id, calendar_free_host_id, created_at);

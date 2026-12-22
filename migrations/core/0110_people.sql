-- TEAM-001: one Dial takes bookings for several people. The first person stays the host profile.
-- An API host partition with a page address is another person, with a calendar of their own; a
-- partition without one keeps sharing the first person's calendar, as before.
-- Everything here is added. No existing row or link changes.
ALTER TABLE api_hosts ADD COLUMN handle TEXT;
ALTER TABLE api_hosts ADD COLUMN name TEXT;
ALTER TABLE api_hosts ADD COLUMN title TEXT;
ALTER TABLE api_hosts ADD COLUMN biography TEXT;
ALTER TABLE api_hosts ADD COLUMN timezone TEXT;
ALTER TABLE api_hosts ADD COLUMN focus_areas_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE api_hosts ADD COLUMN social_proof_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE api_hosts ADD COLUMN removed_at TEXT;
CREATE UNIQUE INDEX api_hosts_handle ON api_hosts(handle) WHERE handle IS NOT NULL;
CREATE INDEX api_event_hosts_host ON api_event_hosts(host_id);

-- TEAM-003: a team with an address is one public page over several people's events.
ALTER TABLE teams ADD COLUMN handle TEXT;
ALTER TABLE teams ADD COLUMN slug TEXT;
ALTER TABLE teams ADD COLUMN page_title TEXT;
ALTER TABLE teams ADD COLUMN page_description TEXT;
CREATE UNIQUE INDEX teams_address ON teams(handle, slug) WHERE handle IS NOT NULL;

-- One page address never means two people, or a person and a shared page, whichever is saved last.
CREATE TRIGGER api_hosts_handle_insert BEFORE INSERT ON api_hosts
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM teams WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;
CREATE TRIGGER api_hosts_handle_update BEFORE UPDATE OF handle ON api_hosts
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM teams WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;
CREATE TRIGGER host_profiles_handle_insert BEFORE INSERT ON host_profiles
WHEN EXISTS (SELECT 1 FROM api_hosts WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM teams WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;
CREATE TRIGGER host_profiles_handle_update BEFORE UPDATE OF handle ON host_profiles
WHEN EXISTS (SELECT 1 FROM api_hosts WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM teams WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;
CREATE TRIGGER teams_handle_insert BEFORE INSERT ON teams
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM api_hosts WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;
CREATE TRIGGER teams_handle_update BEFORE UPDATE OF handle ON teams
WHEN EXISTS (SELECT 1 FROM host_profiles WHERE handle = NEW.handle) OR EXISTS (SELECT 1 FROM api_hosts WHERE handle = NEW.handle)
BEGIN SELECT RAISE(ABORT, 'person_handle_taken'); END;

-- Another person's schedules, one of them their usual hours. NULL is the first person's. It names an
-- api_hosts row without a foreign key: a backup from before 0095 has schedules but no api_hosts, and
-- restore refuses a table that refers to a missing one. People are marked removed, never deleted.
ALTER TABLE availability_schedules ADD COLUMN host_id TEXT;
ALTER TABLE availability_schedules ADD COLUMN host_default INTEGER NOT NULL DEFAULT 0 CHECK (host_default IN (0, 1));
CREATE UNIQUE INDEX availability_schedules_host_default ON availability_schedules(host_id) WHERE host_default = 1;

-- Whose booking it is, kept after its event type is deleted. No row means the first person.
CREATE TABLE booking_people (
 booking_id TEXT PRIMARY KEY NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
 host_id TEXT NOT NULL REFERENCES api_hosts(id)
);
CREATE INDEX booking_people_host ON booking_people(host_id);
CREATE TRIGGER booking_people_assign AFTER INSERT ON bookings
WHEN EXISTS (SELECT 1 FROM api_event_hosts e JOIN api_hosts p ON p.id = e.host_id WHERE e.event_type_id = NEW.event_type_id AND p.handle IS NOT NULL)
BEGIN
 INSERT INTO booking_people (booking_id, host_id) SELECT NEW.id, host_id FROM api_event_hosts WHERE event_type_id = NEW.event_type_id;
END;

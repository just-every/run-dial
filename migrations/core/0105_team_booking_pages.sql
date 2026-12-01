-- Existing teams keep their event assignments and stay private until an owner adds a handle.
ALTER TABLE teams ADD COLUMN handle TEXT;
CREATE UNIQUE INDEX teams_public_handle ON teams(handle) WHERE handle IS NOT NULL;

-- /book/team/<handle> is also a direct event path for a personal host named "team".
-- Keep that host's existing links valid and prevent concurrent writes from taking the namespace.
CREATE TRIGGER team_page_namespace_insert BEFORE INSERT ON teams
WHEN NEW.handle IS NOT NULL AND EXISTS (SELECT 1 FROM host_profiles WHERE handle = 'team')
BEGIN
  SELECT RAISE(ABORT, 'team_page_namespace_in_use');
END;

CREATE TRIGGER team_page_namespace_update BEFORE UPDATE OF handle ON teams
WHEN NEW.handle IS NOT NULL AND EXISTS (SELECT 1 FROM host_profiles WHERE handle = 'team')
BEGIN
  SELECT RAISE(ABORT, 'team_page_namespace_in_use');
END;

CREATE TRIGGER host_team_page_namespace_update BEFORE UPDATE OF handle ON host_profiles
WHEN NEW.handle = 'team' AND EXISTS (SELECT 1 FROM teams WHERE handle IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'team_page_namespace_in_use');
END;

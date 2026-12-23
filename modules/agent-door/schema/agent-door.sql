CREATE TABLE IF NOT EXISTS agent_door_state (
  id INTEGER PRIMARY KEY CHECK(id=1), envelope TEXT, local_document TEXT,
  local_revision INTEGER NOT NULL DEFAULT 0, local_paused INTEGER NOT NULL DEFAULT 0,
  decision_lock TEXT, decision_until INTEGER
);
CREATE TABLE IF NOT EXISTS agent_door_agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, specialist TEXT, sponsor TEXT NOT NULL,
  sponsor_name TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
  window INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, tombstone TEXT
);
CREATE TABLE IF NOT EXISTS agent_door_audit (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  agent TEXT NOT NULL, classes TEXT NOT NULL, row TEXT NOT NULL, evidence TEXT
);
CREATE INDEX IF NOT EXISTS agent_door_audit_agent ON agent_door_audit(agent,sequence);
CREATE TABLE IF NOT EXISTS agent_door_calls (
  agent TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL, decision_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, state TEXT NOT NULL, outcome TEXT, expires_at INTEGER, PRIMARY KEY(agent,key)
);
CREATE TABLE IF NOT EXISTS agent_door_approvals (
  id TEXT PRIMARY KEY, state TEXT NOT NULL, saved TEXT NOT NULL, approvals TEXT NOT NULL DEFAULT '[]',
  result TEXT, version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS agent_door_reviews (
  id TEXT PRIMARY KEY, state TEXT NOT NULL, saved TEXT NOT NULL, marked_by TEXT, marked_at TEXT,
  version INTEGER NOT NULL DEFAULT 0 CHECK(typeof(version)='integer' AND version BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE IF NOT EXISTS agent_door_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, uri TEXT NOT NULL, event TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_door_events_uri ON agent_door_events(uri,sequence);
CREATE TABLE IF NOT EXISTS agent_door_usage (
  decision_id TEXT PRIMARY KEY, at INTEGER NOT NULL, seed TEXT NOT NULL, specialist TEXT, agent TEXT NOT NULL,
  classes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_door_usage_day ON agent_door_usage(at);

CREATE INDEX IF NOT EXISTS agent_door_calls_expiry ON agent_door_calls(expires_at);
CREATE TABLE IF NOT EXISTS agent_door_relay (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, decision_id TEXT NOT NULL, business TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_door_relay_business ON agent_door_relay(business,sequence);
CREATE INDEX IF NOT EXISTS agent_door_relay_decision ON agent_door_relay(decision_id,sequence);
-- Executions inherit only their decision's membership, including no membership.
-- Erasure drops the link, door and consent; preserve its existing membership.
-- Plain INSERT then DELETE: an outer UPSERT's conflict policy overrides a trigger's.
CREATE TRIGGER IF NOT EXISTS agent_door_relay_audit_insert AFTER INSERT ON agent_door_audit
WHEN json_extract(NEW.row,'$.door')='mcp' AND json_extract(NEW.row,'$.consent') IS NOT NULL
BEGIN
  INSERT INTO agent_door_relay(decision_id,business)
    SELECT NEW.id,business FROM (SELECT CASE WHEN json_extract(NEW.row,'$.decision_id') IS NOT NULL THEN
      (SELECT business FROM agent_door_relay WHERE decision_id=json_extract(NEW.row,'$.decision_id') ORDER BY sequence DESC LIMIT 1)
    ELSE COALESCE((SELECT business FROM agent_door_relay WHERE decision_id=NEW.id ORDER BY sequence DESC LIMIT 1),
      (SELECT json_extract(envelope,'$.business') FROM agent_door_state WHERE id=1)) END AS business)
    WHERE business IS NOT NULL;
  DELETE FROM agent_door_relay WHERE decision_id=NEW.id AND (
    sequence<(SELECT MAX(sequence) FROM agent_door_relay WHERE decision_id=NEW.id)
    OR (json_extract(NEW.row,'$.decision_id') IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM agent_door_relay WHERE decision_id=json_extract(NEW.row,'$.decision_id'))));
END;
CREATE TRIGGER IF NOT EXISTS agent_door_relay_audit_update AFTER UPDATE ON agent_door_audit
WHEN EXISTS(SELECT 1 FROM agent_door_relay WHERE decision_id=NEW.id)
  OR (json_extract(NEW.row,'$.door')='mcp' AND json_extract(NEW.row,'$.consent') IS NOT NULL)
BEGIN
  INSERT INTO agent_door_relay(decision_id,business)
    SELECT NEW.id,business FROM (SELECT CASE WHEN json_extract(NEW.row,'$.decision_id') IS NOT NULL THEN
      (SELECT business FROM agent_door_relay WHERE decision_id=json_extract(NEW.row,'$.decision_id') ORDER BY sequence DESC LIMIT 1)
    ELSE COALESCE((SELECT business FROM agent_door_relay WHERE decision_id=NEW.id ORDER BY sequence DESC LIMIT 1),
      (SELECT json_extract(envelope,'$.business') FROM agent_door_state WHERE id=1)) END AS business)
    WHERE business IS NOT NULL;
  DELETE FROM agent_door_relay WHERE decision_id=NEW.id AND (
    sequence<(SELECT MAX(sequence) FROM agent_door_relay WHERE decision_id=NEW.id)
    OR (json_extract(NEW.row,'$.decision_id') IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM agent_door_relay WHERE decision_id=json_extract(NEW.row,'$.decision_id'))));
END;
CREATE TRIGGER IF NOT EXISTS agent_door_relay_approval AFTER UPDATE OF state ON agent_door_approvals
WHEN EXISTS(SELECT 1 FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id'))
BEGIN
  INSERT INTO agent_door_relay(decision_id,business)
    SELECT decision_id,business FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id') ORDER BY sequence DESC LIMIT 1;
  DELETE FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id')
    AND sequence<(SELECT MAX(sequence) FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id'));
END;
CREATE TRIGGER IF NOT EXISTS agent_door_relay_review AFTER UPDATE OF state ON agent_door_reviews
WHEN EXISTS(SELECT 1 FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id'))
BEGIN
  INSERT INTO agent_door_relay(decision_id,business)
    SELECT decision_id,business FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id') ORDER BY sequence DESC LIMIT 1;
  DELETE FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id')
    AND sequence<(SELECT MAX(sequence) FROM agent_door_relay WHERE decision_id=json_extract(NEW.saved,'$.decision_id'));
END;

CREATE TABLE agent_door_retired_refs (digest TEXT PRIMARY KEY, marker TEXT NOT NULL);

-- Installer-issued agent grants: the installing agent's own scoped, revocable grant, minted under install
-- authority (a key ring only the deployer can set). Installation authority: never archived, exported or restored.
CREATE TABLE IF NOT EXISTS agent_door_installer_grants (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, request_jti TEXT NOT NULL UNIQUE, kid TEXT NOT NULL,
  agent TEXT NOT NULL, agent_name TEXT NOT NULL, job TEXT NOT NULL, scopes TEXT NOT NULL, sponsor TEXT NOT NULL,
  issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, revoked_by TEXT, revoked_person TEXT
);
CREATE INDEX IF NOT EXISTS agent_door_installer_grants_agent ON agent_door_installer_grants(agent,job);

CREATE TABLE IF NOT EXISTS agent_door_access_revocations (
  issuer TEXT NOT NULL,
  origin TEXT NOT NULL,
  business TEXT NOT NULL,
  installation_id TEXT NOT NULL,
  token_id TEXT NOT NULL,
  token_exp INTEGER NOT NULL,
  PRIMARY KEY (issuer, origin, business, installation_id, token_id)
);
CREATE INDEX IF NOT EXISTS agent_door_access_revocations_expiry ON agent_door_access_revocations(token_exp);

-- Only rows with a retained binding need to be scanned on delivery.
CREATE INDEX IF NOT EXISTS agent_door_approval_token
  ON agent_door_approvals(json_extract(saved,'$.businessAuthority.tokenId'))
  WHERE json_extract(saved,'$.businessAuthority') IS NOT NULL;

-- An adopted withdrawal and its effect on existing holds commit together.
-- Executing is owned by the original runner. Never declare its effect absent.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_withdrawn AFTER UPDATE OF saved ON agent_door_approvals
WHEN NEW.state='pending' AND json_extract(NEW.saved,'$.withdrawn') IS NOT NULL
BEGIN
  UPDATE agent_door_approvals SET state='refused',version=version+1,
    result=json_set(json_extract(saved,'$.result'),'$.outcome','refused','$.code',json_extract(saved,'$.withdrawn'))
    WHERE id=NEW.id;
  UPDATE agent_door_calls SET state='refused',outcome=(SELECT result FROM agent_door_approvals WHERE id=NEW.id),
    expires_at=coalesce(expires_at,unixepoch()*1000+2592000000)
    WHERE agent=json_extract(NEW.saved,'$.principal.agent.id')
      AND key=coalesce(json_extract(NEW.saved,'$.claimKey'),json_extract(NEW.saved,'$.key'))
      AND decision_id=json_extract(NEW.saved,'$.decision_id');
END;

CREATE TRIGGER IF NOT EXISTS agent_door_approval_retired AFTER INSERT ON agent_door_access_revocations
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_authority_lost')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL
      AND json_extract(saved,'$.businessAuthority') IS NOT NULL
      AND json_extract(saved,'$.businessAuthority.issuer')=NEW.issuer
      AND json_extract(saved,'$.businessAuthority.origin')=NEW.origin
      AND json_extract(saved,'$.businessAuthority.installation')=NEW.installation_id
      AND json_extract(saved,'$.businessAuthority.business')=NEW.business
      AND json_extract(saved,'$.businessAuthority.tokenId')=NEW.token_id
      AND json_extract(saved,'$.businessAuthority.exp')=NEW.token_exp;
END;

CREATE TRIGGER IF NOT EXISTS agent_door_approval_policy AFTER UPDATE OF envelope,local_paused ON agent_door_state
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_authority_lost')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL AND json_extract(saved,'$.businessAuthority') IS NOT NULL
      AND (NEW.local_paused<>0 OR json_extract(NEW.envelope,'$.paused') IS NOT 0
        OR json_extract(NEW.envelope,'$.business') IS NOT json_extract(saved,'$.businessAuthority.business')
        OR json_extract(NEW.envelope,'$.iss') IS NOT json_extract(saved,'$.businessAuthority.issuer')
        OR json_extract(NEW.envelope,'$.aud') IS NOT json_extract(saved,'$.businessAuthority.origin')
        OR json_extract(NEW.envelope,'$.sub') IS NOT json_extract(saved,'$.businessAuthority.installation')
        OR json_extract(saved,'$.principal.agent.id') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.agents'))
        OR json_extract(saved,'$.principal.consent') IN (SELECT value FROM json_each(NEW.envelope,'$.revoked.consents')));
END;

-- Completed reads can still perform a fresh read until their deadline.
-- Other terminal rows never need the original binding again.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_forget AFTER UPDATE OF state ON agent_door_approvals
WHEN NEW.state IN ('rejected','expired','refused','uncertain','executed')
  AND (NEW.state<>'executed' OR json_extract(NEW.saved,'$.key') IS NOT NULL)
  AND json_extract(NEW.saved,'$.businessAuthority') IS NOT NULL
BEGIN
  UPDATE agent_door_approvals SET saved=json_remove(saved,'$.businessAuthority') WHERE id=NEW.id;
END;

-- Drain old Workers first. Pre-source MCP holds with consent were Business calls.
UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_unbound')
  WHERE state='pending' AND result IS NULL AND json_extract(saved,'$.tombstone') IS NULL
    AND json_extract(saved,'$.businessAuthority') IS NULL
    AND (json_extract(saved,'$.principal.source')='business' OR
      (json_extract(saved,'$.principal.source') IS NULL AND json_extract(saved,'$.door')='mcp'
        AND json_extract(saved,'$.principal.consent') IS NOT NULL));

-- A drained execution without a result may already have changed native data.
UPDATE agent_door_approvals SET state='uncertain'
  WHERE state='executing' AND result IS NULL AND json_extract(saved,'$.tombstone') IS NULL
    AND json_extract(saved,'$.businessAuthority') IS NULL
    AND (json_extract(saved,'$.principal.source')='business' OR
      (json_extract(saved,'$.principal.source') IS NULL AND json_extract(saved,'$.door')='mcp'
        AND json_extract(saved,'$.principal.consent') IS NOT NULL));

-- The owner's lasting yes to one kind of customer send. Only adds: one table, one index, one trigger. Safe to run
-- again and to renumber. A row changes once, when it is taken back.
CREATE TABLE IF NOT EXISTS agent_door_standing_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  business TEXT NOT NULL,
  installation TEXT NOT NULL,
  owner TEXT NOT NULL,
  native_owner TEXT NOT NULL,
  surface TEXT NOT NULL,
  rule TEXT NOT NULL,
  classes TEXT NOT NULL CHECK(json_valid(classes)),
  granted_at TEXT NOT NULL,
  granted_by_approval TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS agent_door_standing_active
  ON agent_door_standing_approvals(business, installation, surface) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS agent_door_standing_revoke_only
  BEFORE UPDATE ON agent_door_standing_approvals
  WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_by IS NULL
    OR NEW.id IS NOT OLD.id OR NEW.business IS NOT OLD.business OR NEW.installation IS NOT OLD.installation
    OR NEW.owner IS NOT OLD.owner OR NEW.native_owner IS NOT OLD.native_owner OR NEW.surface IS NOT OLD.surface
    OR NEW.rule IS NOT OLD.rule OR NEW.classes IS NOT OLD.classes OR NEW.granted_at IS NOT OLD.granted_at
    OR NEW.granted_by_approval IS NOT OLD.granted_by_approval
  BEGIN SELECT RAISE(ABORT,'standing_approval_immutable'); END;

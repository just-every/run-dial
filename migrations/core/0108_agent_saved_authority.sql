-- Shared agent door: review versions, the original credential on saved approvals,
-- and withdrawals that close those approvals in the same write.
-- Existing marks are the baseline. No rewrite of saved decisions, markers or relay entries.
ALTER TABLE agent_door_reviews ADD COLUMN version INTEGER NOT NULL DEFAULT 0
  CHECK(typeof(version)='integer' AND version BETWEEN 0 AND 9007199254740991);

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

-- Install after saved-authority.sql and Business settings. Adapters with
-- another Stop store must invalidate these holds in their own Stop write.
CREATE TRIGGER IF NOT EXISTS agent_door_approval_stop AFTER UPDATE OF stopped ON bs_settings
WHEN NEW.singleton=1 AND NEW.stopped=1
BEGIN
  UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','sponsor_unavailable')
    WHERE (state IN ('pending','executing') OR (state='executed' AND json_extract(saved,'$.key') IS NULL))
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL AND json_extract(saved,'$.businessAuthority') IS NOT NULL;
END;

-- Dial keeps unexpired approvals opened before this migration. Their credential
-- was never recorded, so the door decides them under current consent, sponsor,
-- scopes, policy, Pause and Stop. Only these rows carry the mark.
UPDATE agent_door_approvals SET saved=json_set(saved,'$.earlierDoor',1)
  WHERE state IN ('pending','executed') AND json_extract(saved,'$.tombstone') IS NULL
    AND json_extract(saved,'$.expires_at')>strftime('%Y-%m-%dT%H:%M:%fZ','now')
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

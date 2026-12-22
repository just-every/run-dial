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

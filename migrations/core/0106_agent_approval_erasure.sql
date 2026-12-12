-- Older Dial erasures dropped saved.result from expired approvals. Supply the
-- empty decision envelope the live reader needs. The original erasure receipt
-- cannot be reconstructed from these rows, and the approval remains expired.
UPDATE agent_door_approvals
SET saved=json_set(saved,'$.result',json_object('decision',NULL))
WHERE state='expired' AND result IS NULL
  AND json_type(saved,'$.result') IS NULL
  AND json_extract(saved,'$.summary.items[0]')='Client content removed by native person erasure';

-- A delivery already in flight may finish after native erasure closes its
-- approval. It cannot restore the result at the old idempotency key.
CREATE TRIGGER dial_agent_erased_call_outcome
BEFORE UPDATE OF outcome ON agent_door_calls
WHEN json_extract(OLD.outcome,'$.code')='resource_erased'
  AND OLD.outcome IS NOT NEW.outcome
BEGIN
  SELECT RAISE(IGNORE);
END;

-- A concurrent approval delivery can append its event after the scrub batch.
-- Once the approval is erased, there is no longer a live event target.
CREATE TRIGGER dial_agent_erased_approval_event
BEFORE INSERT ON agent_door_events
WHEN instr(NEW.uri,'/agents/approvals/')>0 AND EXISTS (
  SELECT 1 FROM agent_door_approvals
  WHERE id=substr(NEW.uri,instr(NEW.uri,'/agents/approvals/')+length('/agents/approvals/'))
    AND json_type(saved,'$.tombstone')='object'
)
BEGIN
  SELECT RAISE(IGNORE);
END;

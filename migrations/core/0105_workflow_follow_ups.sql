ALTER TABLE workflow_rules ADD COLUMN delay_minutes INTEGER
  CHECK(delay_minutes IS NULL OR (typeof(delay_minutes) = 'integer' AND delay_minutes BETWEEN 0 AND 43200));
ALTER TABLE workflow_rules ADD COLUMN requires_attendance INTEGER NOT NULL DEFAULT 0
  CHECK(requires_attendance IN (0,1));

CREATE UNIQUE INDEX workflow_rules_follow_up_event ON workflow_rules(event_type_id)
  WHERE delay_minutes IS NOT NULL AND removed_at IS NULL;

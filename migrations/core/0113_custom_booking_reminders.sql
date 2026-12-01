ALTER TABLE workflow_rules ADD COLUMN reminder_offset_minutes INTEGER
  CHECK (reminder_offset_minutes BETWEEN 1 AND 10080);
CREATE UNIQUE INDEX workflow_rules_custom_reminder_event ON workflow_rules(event_type_id)
  WHERE reminder_offset_minutes IS NOT NULL AND removed_at IS NULL;

CREATE INDEX delivery_outbox_custom_reminder ON delivery_outbox(
  json_extract(payload_json, '$.customReminder.id'), created_at DESC, id DESC
) WHERE kind = 'reminder' AND json_valid(payload_json);

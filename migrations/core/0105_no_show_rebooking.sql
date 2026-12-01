ALTER TABLE workflow_rules ADD COLUMN trigger_kind TEXT NOT NULL DEFAULT 'booking-created'
  CHECK (trigger_kind IN ('booking-created', 'no-show-rebooking'));

CREATE UNIQUE INDEX workflow_rules_no_show_event ON workflow_rules(event_type_id)
  WHERE trigger_kind = 'no-show-rebooking';

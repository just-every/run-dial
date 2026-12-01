CREATE TABLE report_schedules (
  id TEXT PRIMARY KEY NOT NULL,
  operator_id TEXT NOT NULL,
  operator_generation INTEGER NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('weekly', 'monthly')),
  event_type_id TEXT,
  next_on TEXT NOT NULL,
  disabled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX report_schedules_due_idx ON report_schedules(next_on, id) WHERE disabled_at IS NULL;
CREATE INDEX report_schedules_operator_idx ON report_schedules(operator_id);

CREATE TABLE report_schedule_recipients (
  id TEXT PRIMARY KEY NOT NULL,
  schedule_id TEXT NOT NULL REFERENCES report_schedules(id) ON DELETE CASCADE,
  operator_id TEXT NOT NULL,
  operator_generation INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (schedule_id, operator_id)
);
CREATE INDEX report_schedule_recipients_operator_idx ON report_schedule_recipients(operator_id);

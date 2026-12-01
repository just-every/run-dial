CREATE TABLE managed_event_templates (
 id TEXT PRIMARY KEY NOT NULL,
 source_event_type_id TEXT NOT NULL UNIQUE REFERENCES event_types(id) ON DELETE CASCADE,
 locked_fields_json TEXT NOT NULL CHECK(json_valid(locked_fields_json) AND json_type(locked_fields_json)='array'),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);

CREATE TABLE managed_event_copies (
 id TEXT PRIMARY KEY NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
 template_id TEXT NOT NULL REFERENCES managed_event_templates(id) ON DELETE RESTRICT,
 host_id TEXT NOT NULL REFERENCES api_hosts(id),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 UNIQUE(template_id, host_id)
);

-- Live distribution checks run inside the copy transaction. Archive restoration
-- writes the underlying table and can retain assignments to anonymized hosts.
CREATE INDEX IF NOT EXISTS managed_event_host_partitions ON api_event_hosts(host_id);

CREATE VIEW managed_event_distribution AS
 SELECT id, template_id, host_id, created_at, updated_at, NULL AS host_limit, NULL AS workspace_limit
 FROM managed_event_copies;

CREATE TRIGGER managed_event_distribute INSTEAD OF INSERT ON managed_event_distribution
BEGIN
 SELECT RAISE(ABORT, 'managed_template_source_changed')
 WHERE NOT EXISTS (SELECT 1 FROM event_types WHERE id=NEW.id);
 SELECT RAISE(ABORT, 'managed_template_locks_already_set') WHERE NEW.template_id IS NULL;
 SELECT RAISE(ABORT, 'managed_template_host_unavailable')
 WHERE NOT EXISTS (
  SELECT 1 FROM api_event_hosts eh JOIN api_hosts h ON h.id=eh.host_id
  JOIN oa_operators o ON o.id=h.operator_id
  WHERE eh.event_type_id=NEW.id AND h.id=NEW.host_id AND o.status='active' AND o.role='owner'
 );
 SELECT RAISE(ABORT, 'managed_template_host_capacity')
 WHERE (SELECT count(*) FROM api_event_hosts WHERE host_id=NEW.host_id) > NEW.host_limit;
 SELECT RAISE(ABORT, 'managed_template_workspace_capacity')
 WHERE (SELECT count(*) FROM event_types) > NEW.workspace_limit;
 INSERT INTO managed_event_copies(id,template_id,host_id,created_at,updated_at)
 VALUES(NEW.id,NEW.template_id,NEW.host_id,NEW.created_at,NEW.updated_at);
END;

CREATE TABLE managed_event_assertions (
 value INTEGER NOT NULL CONSTRAINT managed_template_configuration_changed CHECK (value=1)
);

CREATE TRIGGER managed_event_source_retained BEFORE DELETE ON event_types
WHEN EXISTS (
 SELECT 1 FROM managed_event_templates t JOIN managed_event_copies c ON c.template_id=t.id
 WHERE t.source_event_type_id=OLD.id
)
BEGIN
 SELECT RAISE(ABORT, 'managed_template_has_copies');
END;

CREATE TRIGGER managed_event_scalar_lock BEFORE UPDATE OF title, duration_minutes, duration_options_json, location_type, location_label, location_value, locations_json ON event_types
WHEN EXISTS (
 SELECT 1 FROM managed_event_copies c JOIN managed_event_templates t ON t.id=c.template_id
 JOIN event_types source ON source.id=t.source_event_type_id
 JOIN json_each(t.locked_fields_json) field
 WHERE c.id=NEW.id AND (
  (field.value='title' AND NEW.title IS NOT OLD.title AND NEW.title IS NOT source.title)
  OR (field.value='duration'
   AND (NEW.duration_minutes IS NOT OLD.duration_minutes OR NEW.duration_options_json IS NOT OLD.duration_options_json)
   AND (NEW.duration_minutes IS NOT source.duration_minutes OR NEW.duration_options_json IS NOT source.duration_options_json))
  OR (field.value='location'
   AND (NEW.location_type, NEW.location_label, NEW.location_value, NEW.locations_json)
      IS NOT (OLD.location_type, OLD.location_label, OLD.location_value, OLD.locations_json)
   AND (NEW.location_type, NEW.location_label, NEW.location_value, NEW.locations_json)
      IS NOT (source.location_type, source.location_label, source.location_value, source.locations_json))
 )
)
BEGIN
 SELECT RAISE(ABORT, 'managed_template_field_locked');
END;

CREATE TRIGGER managed_event_propagate_scalars AFTER UPDATE OF title, duration_minutes, duration_options_json, location_type, location_label, location_value, locations_json ON event_types
WHEN NEW.title IS NOT OLD.title OR NEW.duration_minutes IS NOT OLD.duration_minutes
 OR NEW.duration_options_json IS NOT OLD.duration_options_json
 OR (NEW.location_type, NEW.location_label, NEW.location_value, NEW.locations_json)
    IS NOT (OLD.location_type, OLD.location_label, OLD.location_value, OLD.locations_json)
BEGIN
 UPDATE event_types SET
  title=CASE WHEN 'title' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.title ELSE event_types.title END,
  duration_minutes=CASE WHEN 'duration' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.duration_minutes ELSE event_types.duration_minutes END,
  duration_options_json=CASE WHEN 'duration' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.duration_options_json ELSE event_types.duration_options_json END,
  location_type=CASE WHEN 'location' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.location_type ELSE event_types.location_type END,
  location_label=CASE WHEN 'location' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.location_label ELSE event_types.location_label END,
  location_value=CASE WHEN 'location' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.location_value ELSE event_types.location_value END,
  locations_json=CASE WHEN 'location' IN (SELECT value FROM json_each(t.locked_fields_json)) THEN NEW.locations_json ELSE event_types.locations_json END,
  updated_at=max(NEW.updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', event_types.updated_at, '+0.001 seconds'))
 FROM managed_event_copies c JOIN managed_event_templates t ON t.id=c.template_id
 WHERE event_types.id=c.id AND t.source_event_type_id=NEW.id AND (
  (NEW.title IS NOT OLD.title AND 'title' IN (SELECT value FROM json_each(t.locked_fields_json)))
  OR ((NEW.duration_minutes IS NOT OLD.duration_minutes OR NEW.duration_options_json IS NOT OLD.duration_options_json)
   AND 'duration' IN (SELECT value FROM json_each(t.locked_fields_json)))
  OR ((NEW.location_type, NEW.location_label, NEW.location_value, NEW.locations_json)
      IS NOT (OLD.location_type, OLD.location_label, OLD.location_value, OLD.locations_json)
   AND 'location' IN (SELECT value FROM json_each(t.locked_fields_json)))
 );
END;

ALTER TABLE workflow_rules ADD COLUMN managed_source_rule_id TEXT;
CREATE UNIQUE INDEX managed_workflow_source ON workflow_rules(managed_source_rule_id, event_type_id)
 WHERE managed_source_rule_id IS NOT NULL;

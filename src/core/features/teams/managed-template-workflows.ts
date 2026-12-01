import { nextEventTimestampSql } from "../../shared/event-revision";
import { createId } from "../../shared/ids";

export function managedWorkflowCreation(db: D1Database, sourceRuleId: string, sourceEventId: string, timestamp: string) {
  return [
    db.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql} WHERE id=?`).bind(timestamp, sourceEventId),
    db.prepare(`INSERT INTO workflow_rules(id,name,event_type_id,operator_id,enabled,enabled_at,subject,text,created_at,updated_at,managed_source_rule_id)
      SELECT ? || hex(randomblob(8)),rule.name,c.id,rule.operator_id,rule.enabled,rule.enabled_at,rule.subject,rule.text,rule.created_at,rule.updated_at,rule.id
      FROM workflow_rules rule JOIN managed_event_templates t ON t.source_event_type_id=rule.event_type_id
      JOIN managed_event_copies c ON c.template_id=t.id JOIN json_each(t.locked_fields_json) field ON field.value='workflows'
      WHERE rule.id=?`).bind(createId().slice(0, 10), sourceRuleId),
  ];
}

export function managedWorkflowUpdate(db: D1Database, sourceRuleId: string, timestamp: string) {
  return [
    db.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql}
      WHERE id=(SELECT event_type_id FROM workflow_rules WHERE id=? AND updated_at=?)`).bind(timestamp, sourceRuleId, timestamp),
    db.prepare(`UPDATE workflow_rules SET name=source.name,subject=source.subject,text=source.text,enabled=source.enabled,
      enabled_at=CASE WHEN source.enabled=0 THEN NULL WHEN workflow_rules.enabled=0 THEN source.enabled_at ELSE workflow_rules.enabled_at END,
      removed_at=source.removed_at,version=workflow_rules.version+1,updated_at=source.updated_at
      FROM workflow_rules source WHERE workflow_rules.managed_source_rule_id=source.id
      AND source.id=? AND source.updated_at=?`).bind(sourceRuleId, timestamp),
  ];
}

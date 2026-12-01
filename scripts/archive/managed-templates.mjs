import { managedTemplateFields } from '../../src/core/shared/managed-template-fields.ts';

export function validateManagedTemplates(db) {
  const templates = db.prepare('SELECT locked_fields_json FROM managed_event_templates').all();
  for (const template of templates) {
    const fields = JSON.parse(template.locked_fields_json);
    if (!Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length
      || fields.some(field => !managedTemplateFields.includes(field))) throw new Error('archive-invalid-managed-fields');
  }
  const invalid = db.prepare(`
    SELECT 1 FROM managed_event_copies c
    LEFT JOIN api_event_hosts h ON h.event_type_id=c.id
    WHERE h.host_id IS NOT c.host_id OR EXISTS (
      SELECT 1 FROM managed_event_templates t WHERE t.source_event_type_id=c.id
    )
    UNION ALL
    SELECT 1 FROM workflow_rules child
    LEFT JOIN workflow_rules source ON source.id=child.managed_source_rule_id
    LEFT JOIN managed_event_copies c ON c.id=child.event_type_id
    LEFT JOIN managed_event_templates t ON t.id=c.template_id
    WHERE child.managed_source_rule_id IS NOT NULL AND (
      source.id IS NULL OR source.event_type_id IS NOT t.source_event_type_id
      OR NOT EXISTS (SELECT 1 FROM json_each(t.locked_fields_json) WHERE value='workflows')
    )
    LIMIT 1
  `).get();
  if (invalid) throw new Error('archive-invalid-managed-relationships');
}

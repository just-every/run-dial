import { prepareEventCopy } from "../event-types/duplicate";
import { createId, nowIso } from "../../shared/ids";
import type { ManagedEvent, ManagedTemplateField } from "./managed-template-fields";

export class ManagedTemplatesRepository {
  constructor(private readonly db: D1Database) {}

  async settings(sourceId: string) {
    const [hosts, template, copies, managed] = await Promise.all([
      this.db.prepare("SELECT id,display_name AS name,email FROM oa_operators WHERE status='active' AND role='owner' ORDER BY display_name,id")
        .all<{ id: string; name: string; email: string }>(),
      this.template(sourceId),
      this.db.prepare(`SELECT h.operator_id AS operatorId,c.id AS eventId FROM managed_event_copies c
        JOIN managed_event_templates t ON t.id=c.template_id JOIN api_hosts h ON h.id=c.host_id
        WHERE t.source_event_type_id=? ORDER BY c.id`).bind(sourceId).all<{ operatorId: string | null; eventId: string }>(),
      this.managedEvent(sourceId),
    ]);
    return { hosts: hosts.results, lockedFields: template ? fields(template.lockedFieldsJson) : null, copies: copies.results, managed };
  }

  async managedEvent(id: string): Promise<ManagedEvent | null> {
    const row = await this.db.prepare(`SELECT t.source_event_type_id AS sourceId,t.locked_fields_json AS lockedFieldsJson
      FROM managed_event_copies c JOIN managed_event_templates t ON t.id=c.template_id WHERE c.id=?`)
      .bind(id).first<{ sourceId: string; lockedFieldsJson: string }>();
    return row ? { sourceId: row.sourceId, lockedFields: fields(row.lockedFieldsJson) } : null;
  }

  private template(sourceId: string) {
    return this.db.prepare("SELECT id,locked_fields_json AS lockedFieldsJson FROM managed_event_templates WHERE source_event_type_id=?")
      .bind(sourceId).first<{ id: string; lockedFieldsJson: string }>();
  }

  async distribute(sourceId: string, operatorIds: string[], lockedFields: ManagedTemplateField[]) {
    if (await this.managedEvent(sourceId)) return { kind: "managed_copy" } as const;
    const prepareCopy = await prepareEventCopy(this.db, sourceId);
    if (!prepareCopy) return { kind: "event_not_found" } as const;
    const sortedFields = JSON.stringify([...lockedFields].sort());
    const timestamp = nowIso();
    await this.db.prepare(`INSERT INTO managed_event_templates (id,source_event_type_id,locked_fields_json,created_at,updated_at)
      SELECT ?,id,?,?,? FROM event_types WHERE id=? ON CONFLICT(source_event_type_id) DO NOTHING`)
      .bind(createId(), sortedFields, timestamp, timestamp, sourceId).run();
    const template = await this.template(sourceId);
    if (!template) return { kind: "event_not_found" } as const;
    if (template.lockedFieldsJson !== sortedFields) return { kind: "locks_already_set" } as const;

    const copies = [];
    const skipped = [];
    for (const operatorId of operatorIds) {
      const existing = await this.assignment(template.id, operatorId);
      if (existing) {
        copies.push({ operatorId, eventId: existing.id });
        continue;
      }
      const { duplicateId, statements } = await prepareCopy(true);
      try {
        await this.db.batch([
          ...statements,
          this.db.prepare(`INSERT INTO api_hosts(id,operator_id,created_at,updated_at)
            SELECT ?,id,?,? FROM oa_operators WHERE id=? AND status='active' AND role='owner' ON CONFLICT(operator_id) DO NOTHING`)
            .bind(createId(), timestamp, timestamp, operatorId),
          this.db.prepare(`INSERT INTO api_event_hosts(event_type_id,host_id)
            SELECT ?,id FROM api_hosts WHERE operator_id=? AND EXISTS(SELECT 1 FROM event_types WHERE id=?)`)
            .bind(duplicateId, operatorId, duplicateId),
          this.db.prepare(`INSERT INTO managed_event_copies(id,template_id,host_id,created_at,updated_at)
            VALUES(?,?,(SELECT id FROM api_hosts WHERE operator_id=?),?,?)`)
            .bind(duplicateId, template.id, operatorId, timestamp, timestamp),
        ]);
        copies.push({ operatorId, eventId: duplicateId });
      } catch (error) {
        const concurrent = await this.assignment(template.id, operatorId);
        if (concurrent) copies.push({ operatorId, eventId: concurrent.id });
        else if (String(error).includes("managed_template_host_unavailable")) skipped.push({ operatorId, reason: "host_unavailable" as const });
        else throw error;
      }
    }
    return { kind: "distributed", copies, skipped } as const;
  }

  private assignment(templateId: string, operatorId: string) {
    return this.db.prepare(`SELECT c.id FROM managed_event_copies c JOIN api_hosts h ON h.id=c.host_id
      WHERE c.template_id=? AND h.operator_id=?`).bind(templateId, operatorId).first<{ id: string }>();
  }
}

function fields(value: string) { return JSON.parse(value) as ManagedTemplateField[]; }

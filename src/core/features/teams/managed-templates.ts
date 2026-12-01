import manifest from "../../../../seed.json";
import { managedTargetQuery, readManagedEvent } from "./managed-template-locks";
import { prepareEventCopy } from "../event-types";
import { createId, nowIso } from "../../shared/ids";
import type { ManagedTemplateField } from "../../shared/managed-template-fields";

export class ManagedTemplatesRepository {
  constructor(private readonly db: D1Database) {}

  async settings(sourceId: string) {
    const [hosts, template, copies] = await Promise.all([
      this.db.prepare("SELECT id,display_name AS name,email FROM oa_operators WHERE status='active' AND role='owner' ORDER BY display_name,id")
        .all<{ id: string; name: string; email: string }>(),
      this.template(sourceId),
      this.db.prepare(`SELECT h.operator_id AS operatorId,c.id AS eventId FROM managed_event_copies c
        JOIN managed_event_templates t ON t.id=c.template_id JOIN api_hosts h ON h.id=c.host_id
        WHERE t.source_event_type_id=? ORDER BY c.id`).bind(sourceId).all<{ operatorId: string | null; eventId: string }>(),
    ]);
    return { hosts: hosts.results, lockedFields: template ? fields(template.lockedFieldsJson) : null, copies: copies.results };
  }

  async assignedHosts() {
    const { results } = await this.db.prepare(`SELECT c.id,o.display_name AS name FROM managed_event_copies c
      JOIN api_hosts h ON h.id=c.host_id LEFT JOIN oa_operators o ON o.id=h.operator_id`).all<{ id: string; name: string | null }>();
    return new Map(results.map(row => [row.id, row.name]));
  }

  managedEvent(id: string) { return readManagedEvent(this.db, id); }

  async targets(sourceId: string, fields: ManagedTemplateField[]) {
    if (!fields.length) return [];
    const { sql, params } = managedTargetQuery(sourceId, fields);
    const { results } = await this.db.prepare(sql).bind(...params).all<{ id: string }>();
    return results.map(row => row.id);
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
    const template = await this.template(sourceId);
    if (template && template.lockedFieldsJson !== sortedFields) return { kind: "locks_already_set" } as const;

    const copies = [];
    const skipped = [];
    for (const operatorId of operatorIds) {
      const existing = await this.assignment(sourceId, operatorId);
      if (existing) {
        copies.push({ operatorId, eventId: existing.id });
        continue;
      }
      const { duplicateId, statements } = await prepareCopy(lockedFields);
      try {
        await this.db.batch([
          ...statements,
          this.db.prepare(`INSERT INTO managed_event_templates (id,source_event_type_id,locked_fields_json,created_at,updated_at)
            SELECT ?,id,?,?,? FROM event_types WHERE id=? ON CONFLICT(source_event_type_id) DO NOTHING`)
            .bind(createId(), sortedFields, timestamp, timestamp, sourceId),
          this.db.prepare(`INSERT INTO api_hosts(id,operator_id,created_at,updated_at)
            SELECT ?,id,?,? FROM oa_operators WHERE id=? AND status='active' AND role='owner' ON CONFLICT(operator_id) DO NOTHING`)
            .bind(createId(), timestamp, timestamp, operatorId),
          this.db.prepare(`INSERT INTO api_event_hosts(event_type_id,host_id)
            SELECT ?,id FROM api_hosts WHERE operator_id=? AND EXISTS(SELECT 1 FROM event_types WHERE id=?)`)
            .bind(duplicateId, operatorId, duplicateId),
          this.db.prepare(`INSERT INTO managed_event_distribution(id,template_id,host_id,created_at,updated_at,host_limit,workspace_limit)
            VALUES(?,(SELECT id FROM managed_event_templates WHERE source_event_type_id=? AND locked_fields_json=?),
              (SELECT id FROM api_hosts WHERE operator_id=?),?,?,?,?)`)
            .bind(duplicateId, sourceId, sortedFields, operatorId, timestamp, timestamp, hostLimit, workspaceLimit),
        ]);
        copies.push({ operatorId, eventId: duplicateId });
      } catch (error) {
        const message = String(error);
        if (message.includes("managed_template_locks_already_set")) return { kind: "locks_already_set" } as const;
        const concurrent = await this.assignment(sourceId, operatorId);
        if (concurrent) copies.push({ operatorId, eventId: concurrent.id });
        else if (message.includes("managed_template_host_unavailable")) skipped.push({ operatorId, reason: "host_unavailable" as const });
        else if (message.includes("managed_template_source_changed")) skipped.push({ operatorId, reason: "source_changed" as const });
        else if (message.includes("managed_template_host_capacity")) skipped.push({ operatorId, ...capacity("event_types_per_host", hostLimit) });
        else if (message.includes("managed_template_workspace_capacity")) skipped.push({ operatorId, ...capacity("event_types_per_workspace", workspaceLimit) });
        else throw error;
      }
    }
    return { kind: "distributed", copies, skipped } as const;
  }

  private assignment(sourceId: string, operatorId: string) {
    return this.db.prepare(`SELECT c.id FROM managed_event_copies c JOIN api_hosts h ON h.id=c.host_id
      JOIN managed_event_templates t ON t.id=c.template_id
      WHERE t.source_event_type_id=? AND h.operator_id=?`).bind(sourceId, operatorId).first<{ id: string }>();
  }
}

function fields(value: string) { return JSON.parse(value) as ManagedTemplateField[]; }

const hostLimit = 50;
const workspaceLimit = Math.max(5000, manifest.limits.maxEventTypes);
function capacity(limitName: "event_types_per_host" | "event_types_per_workspace", limit: number) {
  return { reason: "workspace_capacity_reached" as const, limitName, limit };
}

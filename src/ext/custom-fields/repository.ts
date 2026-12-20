import { createId } from "../../core/shared/ids";
import type { FieldEntity } from "../../core/api/extensions";
import { validValue, type FieldDefinition, type FieldEntry, type FieldValue } from "./model";
const targets = { eventType: ["event_types", "event_type_id"], booking: ["bookings", "booking_id"], availabilityRequest: ["availability_requests", "request_id"] } as const;
type DefinitionRow = Omit<FieldDefinition, "options" | "createdAt" | "updatedAt"> & { options_json: string; created_at: string; updated_at: string };
const definition = (row: DefinitionRow): FieldDefinition => ({ id: row.id, entity: row.entity, label: row.label, kind: row.kind, options: JSON.parse(row.options_json), createdAt: row.created_at, updatedAt: row.updated_at });
type EntryRow = DefinitionRow & { value_json: string | null };
const entry = (row: EntryRow): FieldEntry => ({ ...definition(row), value: JSON.parse(row.value_json ?? "null") });
export class CustomFieldsRepository {
  constructor(private readonly db: D1Database) {}
  async definitions(entity?: FieldEntity) {
    const result = await this.db.prepare(`SELECT * FROM ext_custom_field_definitions ${entity ? "WHERE entity=?" : ""} ORDER BY created_at,id`).bind(...(entity ? [entity] : [])).all<DefinitionRow>();
    return result.results.map(definition);
  }
  async create(input: Omit<FieldDefinition, "id" | "createdAt" | "updatedAt">) {
    const now = new Date().toISOString(), id = createId();
    await this.db.prepare("INSERT INTO ext_custom_field_definitions(id,entity,label,kind,options_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .bind(id,input.entity,input.label,input.kind,JSON.stringify(input.options),now,now).run();
    return { ...input, id, createdAt: now, updatedAt: now };
  }
  async definition(id: string) {
    const row = await this.db.prepare("SELECT * FROM ext_custom_field_definitions WHERE id=?").bind(id).first<DefinitionRow>();
    return row && definition(row);
  }
  async remove(id: string) { return (await this.db.prepare("DELETE FROM ext_custom_field_definitions WHERE id=?").bind(id).run()).meta.changes > 0; }
  async entries(entity: FieldEntity, entityId: string): Promise<FieldEntry[] | null> {
    const [table,column] = targets[entity];
    if (!await this.db.prepare(`SELECT id FROM ${table} WHERE id=?`).bind(entityId).first()) return null;
    const rows = await this.db.prepare(`SELECT d.*,v.value_json FROM ext_custom_field_definitions d
      LEFT JOIN ext_custom_field_values v ON v.definition_id=d.id AND v.${column}=?
      WHERE d.entity=? ORDER BY d.created_at,d.id`).bind(entityId,entity).all<EntryRow>();
    return rows.results.map(entry);
  }
  async entry(entity: FieldEntity, entityId: string, fieldId: string) {
    const [table,column] = targets[entity];
    const row = await this.db.prepare(`SELECT d.*,v.value_json FROM ext_custom_field_definitions d
      JOIN ${table} t ON t.id=?
      LEFT JOIN ext_custom_field_values v ON v.definition_id=d.id AND v.${column}=t.id
      WHERE d.entity=? AND d.id=?`).bind(entityId,entity,fieldId).first<EntryRow>();
    return row && entry(row);
  }
  async set(entity: FieldEntity, entityId: string, fieldId: string, value: FieldValue) {
    const field = await this.entry(entity, entityId, fieldId);
    if (!field) return "missing" as const;
    if (!validValue(field,value)) return "invalid" as const;
    const [,column] = targets[entity];
    if (value === null) await this.db.prepare(`DELETE FROM ext_custom_field_values WHERE definition_id=? AND ${column}=?`).bind(fieldId,entityId).run();
    else {
      const now = new Date().toISOString();
      await this.db.prepare(`INSERT INTO ext_custom_field_values(id,definition_id,entity,kind,${column},value_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(definition_id,${column}) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
        .bind(createId(),fieldId,entity,field.kind,entityId,JSON.stringify(value),now,now).run();
    }
    return "saved" as const;
  }
}

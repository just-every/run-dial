import { createId, nowIso } from "../../shared/ids";
import type { FormRow, RoutingForm, StoredSubmission } from "./types";

const formColumns = "id, title, host_id AS hostId, config_json AS configJson, created_at AS createdAt, updated_at AS updatedAt";

// Match the public keys used by event-type hydration, including older questions with no public_key.
const destinationAvailable = `e.id=? AND e.status='published' AND (? = 0 OR e.request_only=0)
  AND NOT EXISTS(SELECT 1 FROM json_each(?) mapping WHERE NOT EXISTS(
    SELECT 1 FROM event_questions q WHERE q.event_type_id=e.id AND q.kind IN ('text','textarea')
      AND COALESCE(q.public_key, 'q_' || q.id)=json_extract(mapping.value, '$.bookingKey')))`;

export class RoutingRepository {
  constructor(private readonly db: D1Database) {}

  async list(hostId: string) {
    const rows = (await this.db.prepare(`SELECT ${formColumns} FROM routing_forms
      WHERE host_id=? ORDER BY created_at,id`).bind(hostId).all<FormRow>()).results;
    return rows.map(({ configJson, ...row }) => ({ ...row, ...JSON.parse(configJson) as RoutingForm }));
  }

  get(id: string) {
    return this.db.prepare(`SELECT ${formColumns} FROM routing_forms WHERE id=?`).bind(id).first<FormRow>();
  }

  target(eventId: string, teamId?: string, bookable = false, mappings: NonNullable<RoutingForm["rules"][number]["bookingMappings"]> = []) {
    return this.db.prepare(`SELECT e.slug, p.handle FROM event_types e JOIN host_profiles p ON p.singleton_key='default'
      WHERE ${destinationAvailable}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id
        WHERE m.team_id=? AND m.event_type_id=e.id AND t.host_id=p.id))`)
      .bind(eventId, bookable ? 1 : 0, JSON.stringify(mappings), teamId ?? null, teamId ?? null).first<{ slug: string; handle: string }>();
  }

  async create(input: RoutingForm, hostId: string) {
    const id = createId(), now = nowIso();
    await this.db.prepare("INSERT INTO routing_forms(id,title,host_id,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .bind(id, input.title, hostId, JSON.stringify(input), now, now).run();
    return { id, ...input, hostId, createdAt: now, updatedAt: now };
  }

  async update(id: string, hostId: string, updatedAt: string, input: RoutingForm) {
    const now = new Date(Math.max(Date.now(), Date.parse(updatedAt) + 1)).toISOString();
    const row = await this.db.prepare(`UPDATE routing_forms SET title=?,config_json=?,updated_at=? WHERE id=? AND host_id=? AND updated_at=?
      RETURNING created_at AS createdAt`).bind(input.title, JSON.stringify(input), now, id, hostId, updatedAt).first<{ createdAt: string }>();
    if (row) return { id, ...input, hostId, createdAt: row.createdAt, updatedAt: now };
  }

  async issue(formId: string, hash: string, expiresAt: string, revision?: string) {
    const now = nowIso();
    await this.db.prepare("INSERT INTO routing_capabilities(id,form_id,nonce_hash,expires_at,created_at,updated_at,payload_hash) VALUES(?,?,?,?,?,?,?)")
      .bind(createId(), formId, hash, expiresAt, now, now, revision ?? null).run();
  }

  capability(formId: string, hash: string) {
    return this.db.prepare(`SELECT id, expires_at AS expiresAt, submission_id AS submissionId, payload_hash AS payloadHash
      FROM routing_capabilities WHERE form_id=? AND nonce_hash=?`).bind(formId, hash)
      .first<{ id: string; expiresAt: string; submissionId: string | null; payloadHash: string | null }>();
  }

  async result(id: string) {
    const row = await this.db.prepare("SELECT result_json AS result FROM routing_submissions WHERE id=?").bind(id).first<{ result: string }>();
    return row ? JSON.parse(row.result) as StoredSubmission : undefined;
  }

  async submit(form: FormRow, capabilityId: string, payloadHash: string, rule: RoutingForm["rules"][number] | undefined, result: StoredSubmission, bookable: boolean) {
    const now = nowIso(), eventId = rule?.eventTypeId ?? null, teamId = rule?.teamId ?? null;
    const mappings = "bookingPath" in result ? result.bookingMappings ?? [] : [];
    // The first valid insert wins. Its exact submission authorizes consumption in the same D1 batch.
    await this.db.batch([
      this.db.prepare(`INSERT INTO routing_submissions(id,form_id,event_type_id,team_id,host_id,rule_id,state,result_json,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,? FROM routing_capabilities c WHERE c.id=? AND c.form_id=? AND c.consumed_at IS NULL AND c.expires_at>?
        AND EXISTS(SELECT 1 FROM routing_forms f WHERE f.id=c.form_id AND f.updated_at=? AND f.config_json=?)
        AND (? IS NULL OR EXISTS(SELECT 1 FROM event_types e WHERE ${destinationAvailable}))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id
          WHERE m.team_id=? AND m.event_type_id=? AND t.host_id=?))`)
        .bind(result.submissionId, form.id, eventId, teamId, form.hostId, rule?.id ?? null, rule ? "matched" : "disqualified",
          JSON.stringify(result), now, now, capabilityId, form.id, now, form.updatedAt, form.configJson, eventId, eventId, bookable ? 1 : 0, JSON.stringify(mappings),
          teamId, teamId, eventId, form.hostId),
      this.db.prepare(`UPDATE routing_capabilities SET consumed_at=?,submission_id=?,payload_hash=?,updated_at=?
        WHERE id=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM routing_submissions WHERE id=?)`)
        .bind(now, result.submissionId, payloadHash, now, capabilityId, result.submissionId),
    ]);
    return this.result(result.submissionId);
  }
}

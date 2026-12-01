import { createId, nowIso } from "../../shared/ids";
import type { PostBookingRedirect } from "../event-types";
import type { BookingMapping, EventOutcome, FormPresentation, FormRow, RoutingForm, SavedForm, StoredSubmission } from "./types";

const formColumns = "id, title, host_id AS hostId, config_json AS configJson, created_at AS createdAt, updated_at AS updatedAt";

// Match the public keys used by event-type hydration, including older questions with no public_key.
const destinationAvailable = `e.id=? AND e.status='published' AND (? = 0 OR e.request_only=0)
  AND NOT EXISTS(SELECT 1 FROM json_each(?) mapping WHERE NOT EXISTS(
    SELECT 1 FROM event_questions q WHERE q.event_type_id=e.id AND q.kind IN ('text','textarea')
      AND COALESCE(q.public_key, 'q_' || q.id)=json_extract(mapping.value, '$.bookingKey')))`;

type Capability = {
  id: string;
  expiresAt: string;
  submissionId: string | null;
  payloadHash: string | null;
  bookingHandoffHash: string | null;
  conversionHash: string | null;
};
type BookingHandoff = { hash: string; expiresAt: string; redirect?: PostBookingRedirect };

export class RoutingRepository {
  constructor(private readonly db: D1Database) {}

  async list(hostId: string) {
    const rows = (await this.db.prepare(`SELECT id,title,host_id AS hostId,config_json AS configJson,
      created_at AS createdAt,updated_at AS updatedAt FROM routing_forms WHERE host_id=? ORDER BY created_at,id`)
      .bind(hostId).all<FormRow & { createdAt: string; updatedAt: string }>()).results;
    return rows.map(({ configJson, ...row }): SavedForm => ({ ...row, ...JSON.parse(configJson) as RoutingForm }));
  }

  get(id: string) {
    return this.db.prepare(`SELECT ${formColumns} FROM routing_forms WHERE id=?`).bind(id).first<FormRow>();
  }

  async presentation(id: string): Promise<FormPresentation | undefined> {
    const form = await this.get(id);
    if (!form) return;
    const config = JSON.parse(form.configJson) as RoutingForm;
    return { id: form.id, title: form.title, questions: config.questions };
  }

  target(eventId: string, teamId?: string, bookable = false, mappings: BookingMapping[] = []) {
    return this.db.prepare(`SELECT e.slug, p.handle FROM event_types e JOIN scheduling_host_profiles p ON p.calendar_free_host_id IS e.calendar_free_host_id
      WHERE ${destinationAvailable}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id
        WHERE m.team_id=? AND m.event_type_id=e.id AND t.host_id=(SELECT id FROM host_profiles WHERE singleton_key='default')))`)
      .bind(eventId, bookable ? 1 : 0, JSON.stringify(mappings), teamId ?? null, teamId ?? null).first<{ slug: string; handle: string }>();
  }

  async create(input: RoutingForm, hostId: string): Promise<SavedForm> {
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
    return this.db.prepare(`SELECT id,expires_at AS expiresAt,submission_id AS submissionId,payload_hash AS payloadHash,
      booking_handoff_hash AS bookingHandoffHash, booking_conversion_hash AS conversionHash FROM routing_capabilities WHERE form_id=? AND nonce_hash=?`).bind(formId, hash).first<Capability>();
  }

  async result(id: string) {
    const row = await this.db.prepare("SELECT result_json AS result FROM routing_submissions WHERE id=?").bind(id).first<{ result: string }>();
    return row ? JSON.parse(row.result) as StoredSubmission : undefined;
  }

  async bookingHandoff(hash: string, eventTypeId: string, hostId: string, now: string) {
    const row = await this.db.prepare(`SELECT c.booking_redirect_json AS redirect FROM routing_capabilities c
      JOIN routing_submissions s ON s.id=c.submission_id AND s.form_id=c.form_id
      WHERE c.booking_handoff_hash=? AND c.booking_handoff_expires_at>? AND s.event_type_id=? AND s.host_id=?`)
      .bind(hash, now, eventTypeId, hostId).first<{ redirect: string | null }>();
    return row && { redirect: row.redirect ? JSON.parse(row.redirect) as PostBookingRedirect : undefined };
  }

  async submit(input: { form: FormRow; capabilityId: string; payloadHash: string; ruleId: string | null; event?: EventOutcome; result: StoredSubmission; bookable?: boolean; handoff?: BookingHandoff; source: string | null; conversionHash: string | null }) {
    const { form, capabilityId, payloadHash, ruleId, event, result, bookable, handoff, source, conversionHash } = input;
    const now = nowIso(), eventId = event?.eventTypeId ?? null, teamId = event?.teamId ?? null;
    // The submission, capability consumption and its handoff snapshot commit together.
    await this.db.batch([
      this.db.prepare(`INSERT INTO routing_submissions(id,form_id,event_type_id,team_id,host_id,rule_id,state,result_json,created_at,updated_at,conversion_tracked,source)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? FROM routing_capabilities c JOIN routing_forms f ON f.id=c.form_id
        WHERE c.id=? AND f.id=? AND f.config_json=? AND f.updated_at=? AND c.consumed_at IS NULL AND c.expires_at>?
        AND (? IS NULL OR EXISTS(SELECT 1 FROM event_types e WHERE ${destinationAvailable}))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id WHERE m.team_id=? AND m.event_type_id=? AND t.host_id=?))`)
        .bind(result.submissionId, form.id, eventId, teamId, form.hostId, ruleId, "message" in result ? "disqualified" : "matched",
          JSON.stringify(result), now, now, conversionHash === null ? 0 : 1, source, capabilityId, form.id, form.configJson, form.updatedAt, now, eventId, eventId, bookable ? 1 : 0, JSON.stringify(result.bookingMappings ?? []), teamId, teamId, eventId, form.hostId),
      this.db.prepare(`UPDATE routing_capabilities SET consumed_at=?,submission_id=?,payload_hash=?,updated_at=?,
        booking_handoff_hash=?,booking_handoff_expires_at=?,booking_redirect_json=?,booking_conversion_hash=?
        WHERE id=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM routing_submissions WHERE id=?)`)
        .bind(now, result.submissionId, payloadHash, now, handoff?.hash ?? null, handoff?.expiresAt ?? null,
          handoff?.redirect ? JSON.stringify(handoff.redirect) : null, conversionHash, capabilityId, result.submissionId),
    ]);
    return this.result(result.submissionId);
  }
}

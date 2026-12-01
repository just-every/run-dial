import { createId, nowIso } from "../../shared/ids";
import type { PostBookingRedirect } from "../event-types";
import type { EventOutcome, FormPresentation, FormRow, RoutingForm, SavedForm, SubmissionResult } from "./types";

type Capability = {
  id: string;
  expiresAt: string;
  submissionId: string | null;
  payloadHash: string | null;
  bookingHandoffHash: string | null;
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

  async get(id: string) {
    return this.db.prepare("SELECT id,title,host_id AS hostId,config_json AS configJson FROM routing_forms WHERE id=?").bind(id).first<FormRow>();
  }

  async presentation(id: string): Promise<FormPresentation | undefined> {
    const form = await this.get(id);
    if (!form) return;
    const config = JSON.parse(form.configJson) as RoutingForm;
    return { id: form.id, title: form.title, questions: config.questions };
  }

  async target(eventId: string, teamId?: string) {
    return this.db.prepare(`SELECT e.slug,p.handle FROM event_types e JOIN host_profiles p ON p.singleton_key='default'
      WHERE e.id=? AND e.status='published' AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id WHERE m.team_id=? AND m.event_type_id=e.id AND t.host_id=p.id))`)
      .bind(eventId, teamId ?? null, teamId ?? null).first<{ slug: string; handle: string }>();
  }

  async create(input: RoutingForm, hostId: string): Promise<SavedForm> {
    const id = createId(), now = nowIso();
    await this.db.prepare("INSERT INTO routing_forms(id,title,host_id,config_json,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .bind(id, input.title, hostId, JSON.stringify(input), now, now).run();
    return { id, ...input, hostId, createdAt: now, updatedAt: now };
  }

  async update(id: string, hostId: string, input: RoutingForm): Promise<SavedForm | undefined> {
    const now = nowIso();
    const row = await this.db.prepare(`UPDATE routing_forms SET title=?,config_json=?,updated_at=? WHERE id=? AND host_id=?
      RETURNING created_at AS createdAt`).bind(input.title, JSON.stringify(input), now, id, hostId).first<{ createdAt: string }>();
    if (row) return { id, ...input, hostId, createdAt: row.createdAt, updatedAt: now };
  }

  async issue(formId: string, hash: string, expiresAt: string) {
    const now = nowIso();
    await this.db.prepare("INSERT INTO routing_capabilities(id,form_id,nonce_hash,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?)")
      .bind(createId(), formId, hash, expiresAt, now, now).run();
  }

  async capability(formId: string, hash: string) {
    return this.db.prepare(`SELECT id,expires_at AS expiresAt,submission_id AS submissionId,payload_hash AS payloadHash,
      booking_handoff_hash AS bookingHandoffHash FROM routing_capabilities WHERE form_id=? AND nonce_hash=?`).bind(formId, hash).first<Capability>();
  }

  async result(id: string) {
    const row = await this.db.prepare("SELECT result_json AS result FROM routing_submissions WHERE id=?").bind(id).first<{ result: string }>();
    return row ? JSON.parse(row.result) as SubmissionResult : undefined;
  }

  async bookingHandoff(hash: string, eventTypeId: string, hostId: string, now: string) {
    const row = await this.db.prepare(`SELECT c.booking_redirect_json AS redirect FROM routing_capabilities c
      JOIN routing_submissions s ON s.id=c.submission_id AND s.form_id=c.form_id
      WHERE c.booking_handoff_hash=? AND c.booking_handoff_expires_at>? AND s.event_type_id=? AND s.host_id=?`)
      .bind(hash, now, eventTypeId, hostId).first<{ redirect: string | null }>();
    return row && { redirect: row.redirect ? JSON.parse(row.redirect) as PostBookingRedirect : undefined };
  }

  async submit(input: { form: FormRow; capabilityId: string; payloadHash: string; ruleId: string | null; event?: EventOutcome; result: SubmissionResult; handoff?: BookingHandoff }) {
    const { form, capabilityId, payloadHash, ruleId, event, result, handoff } = input;
    const now = nowIso(), eventId = event?.eventTypeId ?? null, teamId = event?.teamId ?? null;
    // The submission, capability consumption and its handoff snapshot commit together.
    await this.db.batch([
      this.db.prepare(`INSERT INTO routing_submissions(id,form_id,event_type_id,team_id,host_id,rule_id,state,result_json,created_at,updated_at)
        SELECT ?,?,?,?,?,?,?,?,?,? FROM routing_capabilities c JOIN routing_forms f ON f.id=c.form_id
        WHERE c.id=? AND f.id=? AND f.config_json=? AND c.consumed_at IS NULL AND c.expires_at>?
        AND (? IS NULL OR EXISTS(SELECT 1 FROM event_types e WHERE e.id=? AND e.status='published'))
        AND (? IS NULL OR EXISTS(SELECT 1 FROM team_event_types m JOIN teams t ON t.id=m.team_id WHERE m.team_id=? AND m.event_type_id=? AND t.host_id=?))`)
        .bind(result.submissionId, form.id, eventId, teamId, form.hostId, ruleId, "message" in result ? "disqualified" : "matched",
          JSON.stringify(result), now, now, capabilityId, form.id, form.configJson, now, eventId, eventId, teamId, teamId, eventId, form.hostId),
      this.db.prepare(`UPDATE routing_capabilities SET consumed_at=?,submission_id=?,payload_hash=?,updated_at=?,
        booking_handoff_hash=?,booking_handoff_expires_at=?,booking_redirect_json=?
        WHERE id=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM routing_submissions WHERE id=?)`)
        .bind(now, result.submissionId, payloadHash, now, handoff?.hash ?? null, handoff?.expiresAt ?? null,
          handoff?.redirect ? JSON.stringify(handoff.redirect) : null, capabilityId, result.submissionId),
    ]);
    return this.result(result.submissionId);
  }
}

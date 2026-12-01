import { createId } from "../../shared/ids";
import type { ReportCadence, ReportRecipient, ReportSchedule } from "./schedule-types";

type DueSchedule = Pick<ReportSchedule, "id" | "cadence" | "eventTypeId" | "eventTypeTitle" | "nextOn">;
type ScheduleInput = { cadence: ReportCadence; eventTypeId?: string; recipientIds: string[] };

// The mirror records the access generation. Reactivating an identity doesn't renew prior subscriptions.
const activeOperators = `SELECT o.id, o.normalized_email AS email, o.access_generation AS generation, a.role
  FROM operators o JOIN oa_operators a ON a.id = o.id
  WHERE a.status = 'active' AND a.email = o.normalized_email AND o.removed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email = o.normalized_email)`;
const scheduleFields = `s.id, s.cadence, s.event_type_id AS eventTypeId, e.title AS eventTypeTitle, s.next_on AS nextOn`;
const scheduleSource = `FROM report_schedules s LEFT JOIN event_types e ON e.id = s.event_type_id`;
const activeAuthor = `JOIN active owner ON owner.id = s.operator_id AND owner.generation = s.operator_generation AND owner.role = 'owner'`;

export class ReportScheduleRepository {
  constructor(private readonly db: D1Database) {}

  async list() {
    const [members, schedules] = await this.db.batch([
      this.db.prepare(`SELECT id, email FROM (${activeOperators}) ORDER BY email`),
      this.db.prepare(`WITH active AS (${activeOperators})
        SELECT ${scheduleFields}, s.disabled_at AS disabledAt,
          (SELECT json_group_array(json_object('id', a.id, 'email', a.email))
            FROM report_schedule_recipients r JOIN active a ON a.id = r.operator_id AND a.generation = r.operator_generation
            WHERE r.schedule_id = s.id) AS recipientsJson
        ${scheduleSource}
        ORDER BY s.disabled_at IS NOT NULL, s.created_at, s.id`),
    ]);
    const rows = schedules.results as Array<Omit<ReportSchedule, "recipients"> & { recipientsJson: string }>;
    return { members: members.results as ReportRecipient[], schedules: rows.map(({ recipientsJson, ...schedule }) => ({
      ...schedule, recipients: (JSON.parse(recipientsJson) as ReportRecipient[]).sort((a, b) => a.email.localeCompare(b.email)),
    })) };
  }

  async create(operatorId: string, input: ScheduleInput, nextOn: string, now: string) {
    const id = createId();
    const selected = JSON.stringify(input.recipientIds.map(operatorId => ({ operatorId, id: createId() })));
    const [created] = await this.db.batch([
      this.db.prepare(`WITH active AS (${activeOperators})
        INSERT INTO report_schedules(id, operator_id, operator_generation, cadence, event_type_id, next_on, created_at, updated_at)
        SELECT ?1, owner.id, owner.generation, ?3, ?4, ?5, ?6, ?6 FROM active owner
        WHERE owner.id = ?2 AND owner.role = 'owner'
          AND (?4 IS NULL OR EXISTS (SELECT 1 FROM event_types WHERE id = ?4))
          AND NOT EXISTS (SELECT 1 FROM json_each(?7) pick
            WHERE NOT EXISTS (SELECT 1 FROM active WHERE id = json_extract(pick.value, '$.operatorId')))`)
        .bind(id, operatorId, input.cadence, input.eventTypeId ?? null, nextOn, now, selected),
      this.db.prepare(`WITH active AS (${activeOperators})
        INSERT INTO report_schedule_recipients(id, schedule_id, operator_id, operator_generation, created_at, updated_at)
        SELECT json_extract(pick.value, '$.id'), s.id, a.id, a.generation, ?2, ?2
        FROM report_schedules s CROSS JOIN json_each(?3) pick
        JOIN active a ON a.id = json_extract(pick.value, '$.operatorId') WHERE s.id = ?1`)
        .bind(id, now, selected),
    ]);
    return created.meta.changes === 1 ? id : undefined;
  }

  async disable(id: string, now: string) {
    return Boolean(await this.db.prepare(`UPDATE report_schedules
      SET disabled_at = COALESCE(disabled_at, ?2), updated_at = COALESCE(disabled_at, ?2) WHERE id = ?1 RETURNING id`)
      .bind(id, now).first());
  }

  async due(date: string) {
    const result = await this.db.prepare(`WITH active AS (${activeOperators})
      SELECT ${scheduleFields} ${scheduleSource} ${activeAuthor}
      WHERE s.disabled_at IS NULL AND s.next_on <= ? ORDER BY s.next_on, s.id LIMIT 25`).bind(date).all<DueSchedule>();
    return result.results;
  }

  async dispatch(schedule: DueSchedule, nextOn: string, now: string, message: { subject: string; text: string }) {
    const recipients = await this.db.prepare("SELECT id FROM report_schedule_recipients WHERE schedule_id = ?").bind(schedule.id).all<{ id: string }>();
    const deliveries = JSON.stringify(recipients.results.map(recipient => ({ recipientId: recipient.id, outboxId: createId() })));
    // Insert the whole recipient batch and advance the cursor atomically. A parallel or repeated tick
    // can only insert while this exact period is due. The provider key survives all delivery retries.
    await this.db.batch([
      this.db.prepare(`WITH active AS (${activeOperators})
        INSERT INTO delivery_outbox(id, kind, idempotency_key, payload_json, state, next_attempt_at, created_at, updated_at)
        SELECT json_extract(pick.value, '$.outboxId'), 'mail_send', 'report:' || s.id || ':' || s.next_on || ':' || a.id,
          json_object('messageKind', 'scheduled_report', 'reportScheduleId', s.id, 'reportRecipientId', r.id,
            'recipientRole', 'operator', 'operatorAccess', json_object('id', a.id, 'generation', a.generation),
            'to', a.email, 'subject', ?5, 'text', ?6), 'pending', ?4, ?4, ?4
        FROM report_schedules s ${activeAuthor}
        JOIN report_schedule_recipients r ON r.schedule_id = s.id
        JOIN active a ON a.id = r.operator_id AND a.generation = r.operator_generation
        JOIN json_each(?3) pick ON r.id = json_extract(pick.value, '$.recipientId')
        WHERE s.id = ?1 AND s.next_on = ?2 AND s.disabled_at IS NULL
        ON CONFLICT(idempotency_key) DO NOTHING`)
        .bind(schedule.id, schedule.nextOn, deliveries, now, message.subject, message.text),
      this.db.prepare(`UPDATE report_schedules SET next_on = ?, updated_at = ?
        WHERE id = ? AND next_on = ? AND disabled_at IS NULL`).bind(nextOn, now, schedule.id, schedule.nextOn),
    ]);
  }
}

/** Recheck pending and retried commands inside the shared operator mail invocation boundary. */
export async function reportScheduleMailAuthorized(db: D1Database, payload: Record<string, unknown>, to: string) {
  if (typeof payload.reportScheduleId !== "string" || typeof payload.reportRecipientId !== "string") return false;
  return Boolean(await db.prepare(`WITH active AS (${activeOperators})
    SELECT 1 FROM report_schedules s ${activeAuthor}
    JOIN report_schedule_recipients r ON r.schedule_id = s.id
    JOIN active a ON a.id = r.operator_id AND a.generation = r.operator_generation
    WHERE s.id = ? AND s.disabled_at IS NULL AND r.id = ? AND a.email = ?`)
    .bind(payload.reportScheduleId, payload.reportRecipientId, to).first());
}

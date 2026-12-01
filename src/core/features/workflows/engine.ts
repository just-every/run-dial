import { createId } from "../../shared/ids";
import { workflowBookingEligible, workflowDue } from "./eligibility";

type Candidate = {
  workflowId: string; version: number; operatorId: string; subject: string; text: string;
  bookingId: string; occurrenceId: string; inviteeEmail: string; delayMinutes: number | null;
};

const eligibleBookings = `
  FROM workflow_rules r JOIN oa_operators owner ON owner.id=r.operator_id
  JOIN bookings b ON b.event_type_id=r.event_type_id
  JOIN booking_occurrences o ON o.id=b.current_occurrence_id
  CROSS JOIN (SELECT ? AS now) clock
  WHERE r.trigger_kind='booking-created' AND r.reminder_offset_minutes IS NULL AND r.enabled=1 AND r.removed_at IS NULL AND r.enabled_at IS NOT NULL
    AND owner.status='active' AND owner.role='owner'
    AND b.created_at<=clock.now AND ${workflowBookingEligible} AND ${workflowDue}
    AND NOT EXISTS (
      SELECT 1 FROM workflow_dispatches d LEFT JOIN delivery_outbox prior ON prior.id=d.outbox_id
      WHERE d.workflow_id=r.id AND d.booking_id=b.id
        AND NOT COALESCE(r.delay_minutes IS NOT NULL
          AND (prior.occurrence_id<>o.id OR d.workflow_version<>r.version)
          AND (prior.state='pending' OR (prior.state='failed'
            AND prior.last_error_code IN ('superseded_occurrence','workflow_authority_revoked')))
          AND json_type(prior.payload_json,'$.wireMail') IS NULL, 0)
    )`;

/** A new occurrence or rule version may replace an unsent command. Frozen mail may have reached the provider. */
export async function runWorkflows(db: D1Database, now = new Date()) {
  const timestamp = now.toISOString();
  const candidates = (await db.prepare(`SELECT r.id AS workflowId,r.version,r.operator_id AS operatorId,r.subject,r.text,
    b.id AS bookingId,o.id AS occurrenceId,b.invitee_email AS inviteeEmail,r.delay_minutes AS delayMinutes
    ${eligibleBookings}
    ORDER BY b.created_at,b.id,r.id LIMIT 100`).bind(timestamp).all<Candidate>()).results;
  let queued = 0;
  for (const candidate of candidates) {
    const id = createId(), outboxId = createId();
    const bookingKey = `workflow:${candidate.workflowId}:${candidate.bookingId}`;
    const key = candidate.delayMinutes === null ? bookingKey : `${bookingKey}:${candidate.occurrenceId}:${candidate.version}`;
    const payload = JSON.stringify({
      to: candidate.inviteeEmail, subject: candidate.subject, text: candidate.text,
      recipientRole: "invitee", messageKind: "workflow", workflowId: candidate.workflowId,
      workflowVersion: candidate.version, workflowCreatorId: candidate.operatorId,
    });
    const results = await db.batch([
      db.prepare(`INSERT INTO workflow_dispatches(id,workflow_id,booking_id,outbox_id,workflow_version,created_at)
        SELECT ?,r.id,b.id,?,r.version,? ${eligibleBookings}
        AND r.id=? AND r.version=? AND b.id=? AND o.id=?
        ON CONFLICT(workflow_id,booking_id) DO UPDATE SET outbox_id=excluded.outbox_id,
          workflow_version=excluded.workflow_version,created_at=excluded.created_at,id=excluded.id`)
        .bind(id,outboxId,timestamp,timestamp,candidate.workflowId,candidate.version,candidate.bookingId,candidate.occurrenceId),
      db.prepare(`INSERT INTO delivery_outbox
        (id,kind,idempotency_key,booking_id,occurrence_id,request_id,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
        SELECT ?,'mail_send',?,?,?,NULL,?,'pending',0,?,?,?
        WHERE EXISTS(SELECT 1 FROM workflow_dispatches WHERE id=? AND outbox_id=?)`)
        .bind(outboxId,key,candidate.bookingId,candidate.occurrenceId,payload,timestamp,timestamp,timestamp,id,outboxId),
    ]);
    queued += results[1].meta.changes;
  }
  return { queued };
}

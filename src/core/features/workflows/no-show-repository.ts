import { createId } from "../../shared/ids";

const subject = "Choose a new time for your booking";
const message = "If you still want to meet, you can book another time using the link below.";

export class NoShowRebookingRepository {
  constructor(private readonly binding: D1Database) {}

  async read(eventTypeId: string) {
    const row = await this.binding.prepare(`
      SELECT CASE WHEN owner.id IS NOT NULL THEN rule.enabled ELSE 0 END AS enabled
      FROM event_types event
      LEFT JOIN workflow_rules rule ON rule.event_type_id = event.id
        AND rule.trigger_kind = 'no-show-rebooking' AND rule.removed_at IS NULL
      LEFT JOIN oa_operators owner ON owner.id = rule.operator_id
        AND owner.status = 'active' AND owner.role = 'owner'
      WHERE event.id = ?
    `).bind(eventTypeId).first<{ enabled: number }>();
    return row ? { enabled: row.enabled === 1 } : null;
  }

  async save(eventTypeId: string, operatorId: string, enabled: boolean, now: string) {
    const active = enabled ? 1 : 0;
    await this.binding.prepare(`
      INSERT INTO workflow_rules (id, name, event_type_id, operator_id, trigger_kind,
        enabled, enabled_at, subject, text, created_at, updated_at)
      SELECT ?, 'No-show rebooking email', id, ?, 'no-show-rebooking', ?, ?, ?, ?, ?, ?
      FROM event_types WHERE id = ?
      ON CONFLICT (event_type_id) WHERE trigger_kind = 'no-show-rebooking' DO UPDATE SET
        operator_id = excluded.operator_id, enabled = excluded.enabled, enabled_at = excluded.enabled_at,
        version = workflow_rules.version + 1, updated_at = excluded.updated_at
      WHERE workflow_rules.enabled <> excluded.enabled
        OR (excluded.enabled = 1 AND NOT EXISTS (
          SELECT 1 FROM oa_operators owner WHERE owner.id = workflow_rules.operator_id
            AND owner.status = 'active' AND owner.role = 'owner'
        ))
    `).bind(createId(), operatorId, active, enabled ? now : null, subject, message, now, now, eventTypeId).run();
    return this.read(eventTypeId);
  }

  /** Run before updating attendance in the same D1 batch, so note edits and pre-opt-in marks don't send. */
  queueOnMark(bookingId: string, occurrenceId: string, now: string) {
    const dispatchId = createId();
    const outboxId = createId();
    return [
      this.binding.prepare(`
        INSERT INTO workflow_dispatches (id, workflow_id, booking_id, outbox_id, workflow_version, created_at)
        SELECT ?, rule.id, booking.id, ?, rule.version, ?
        FROM bookings booking
        JOIN booking_occurrences occurrence ON occurrence.id = booking.current_occurrence_id
        JOIN event_types event ON event.id = booking.event_type_id
        JOIN workflow_rules rule ON rule.event_type_id = event.id
        JOIN oa_operators owner ON owner.id = rule.operator_id
        WHERE booking.id = ? AND occurrence.id = ? AND occurrence.end_at <= ?
          AND booking.state IN ('confirmed', 'rescheduled')
          AND event.status = 'published' AND event.request_only = 0
          AND owner.status = 'active' AND owner.role = 'owner'
          AND rule.trigger_kind = 'no-show-rebooking' AND rule.enabled = 1 AND rule.removed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM booking_attendance WHERE booking_id = booking.id AND status = 'no_show')
          AND NOT EXISTS (SELECT 1 FROM delivery_outbox WHERE idempotency_key = 'workflow:' || rule.id || ':' || booking.id)
        ON CONFLICT (workflow_id, booking_id) DO NOTHING
      `).bind(dispatchId, outboxId, now, bookingId, occurrenceId, now),
      this.binding.prepare(`
        INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id,
          payload_json, state, attempts, next_attempt_at, created_at, updated_at)
        SELECT dispatch.outbox_id, 'mail_send', 'workflow:' || rule.id || ':' || booking.id, booking.id,
          booking.current_occurrence_id, NULL,
          json_object('to', booking.invitee_email, 'subject', rule.subject, 'text', rule.text,
            'recipientRole', 'invitee', 'messageKind', 'workflow', 'workflowId', rule.id,
            'workflowVersion', rule.version, 'workflowCreatorId', rule.operator_id),
          'pending', 0, ?, ?, ?
        FROM workflow_dispatches dispatch
        JOIN workflow_rules rule ON rule.id = dispatch.workflow_id
        JOIN bookings booking ON booking.id = dispatch.booking_id
        WHERE dispatch.id = ?
      `).bind(now, now, now, dispatchId),
    ];
  }
}

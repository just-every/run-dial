import { createId } from "../../shared/ids";

/** New occurrences receive one durable command per configured reminder. */
export function customReminderStatement(db: D1Database, bookingId: string, occurrenceId: string, now: string) {
  return db.prepare(`INSERT INTO delivery_outbox
    (id, kind, idempotency_key, booking_id, occurrence_id, payload_json, state, attempts, next_attempt_at, last_error_code, created_at, updated_at)
    SELECT ?, 'reminder', 'workflow:' || id || ':occurrence:' || occurrence_id, booking_id, occurrence_id,
      json_object('to', invitee_email, 'recipientRole', 'invitee', 'customReminder',
        json_object('id', id, 'enabledAt', enabled_at, 'subject', subject, 'text', text, 'scheduledAt', due_at)),
      CASE WHEN due_at >= ? THEN 'pending' ELSE 'failed' END, 0, due_at,
      CASE WHEN due_at < ? THEN 'reminder_offset_elapsed' END, ?, ?
    FROM (
      SELECT rule.id, rule.enabled_at, rule.subject, rule.text, b.invitee_email, b.id AS booking_id,
        o.id AS occurrence_id, strftime('%Y-%m-%dT%H:%M:%fZ', o.start_at, '-' || rule.reminder_offset_minutes || ' minutes') AS due_at
      FROM bookings b
      JOIN booking_occurrences o ON o.id = b.current_occurrence_id
      JOIN workflow_rules rule ON rule.event_type_id = b.event_type_id
      JOIN oa_operators owner ON owner.id = rule.operator_id
      WHERE b.id = ? AND o.id = ? AND o.is_current = 1 AND b.state IN ('confirmed', 'rescheduled') AND b.imported = 0
        AND rule.reminder_offset_minutes IS NOT NULL AND rule.removed_at IS NULL AND rule.enabled = 1 AND rule.enabled_at <= ?
        AND owner.status = 'active' AND owner.role = 'owner'
    ) WHERE true
    ON CONFLICT(idempotency_key) DO NOTHING`).bind(createId(), now, now, now, now, bookingId, occurrenceId, now);
}

export async function customReminderAuthorized(db: D1Database, bookingId: string, rule: { id: string; enabledAt: string }) {
  return Boolean(await db.prepare(`SELECT 1 FROM workflow_rules rule
    JOIN oa_operators owner ON owner.id = rule.operator_id
    JOIN bookings booking ON booking.event_type_id = rule.event_type_id
    WHERE booking.id = ? AND rule.id = ? AND rule.enabled_at = ? AND rule.enabled = 1
      AND rule.reminder_offset_minutes IS NOT NULL AND rule.removed_at IS NULL
      AND owner.status = 'active' AND owner.role = 'owner'`).bind(bookingId, rule.id, rule.enabledAt).first());
}

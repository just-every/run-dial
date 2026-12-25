import { operatorRecipientAdmission } from "../delivery/mail";
import { createId } from "../../shared/ids";
import { reminderOffsets } from "../../shared/reminder-offsets";
import { remindersOff, remindersResting } from "../../shared/set-aside-mail";
import type { BookingEmail } from "./types";

/** Puts the reminders of a visit's present time to rest, or wakes those whose time is still to come. A client who wants
 * no reminders gets none on waking, and mail restored from a backup stays history. */
export async function restReminders(binding: D1Database, bookingId: string, occurrenceId: string, rest: boolean, now: string) {
  const own = `kind='reminder' AND booking_id=?2 AND occurrence_id=?3
    AND EXISTS (SELECT 1 FROM bookings b WHERE b.id=?2 AND b.current_occurrence_id=?3 AND b.state IN ('confirmed','rescheduled'))`;
  const resting = `state='failed' AND last_error_code='${remindersResting}'`, restored = "json_extract(payload_json,'$.archiveHistorical') IS 1";
  const unwanted = `json_extract(payload_json,'$.recipientRole')='invitee' AND EXISTS (SELECT 1 FROM bookings b JOIN client_aliases a ON a.email=b.invitee_email_folded
    JOIN client_profiles c ON c.id=a.client_id WHERE b.id=?2 AND c.reminders_off_at IS NOT NULL)`;
  await binding.batch((rest ? [
    `UPDATE delivery_outbox SET state='failed',last_error_code='${remindersResting}',updated_at=?1 WHERE ${own}
      AND (state='pending' OR (state='failed' AND last_error_code='${remindersOff}' AND next_attempt_at>?1))`,
  ] : [
    `UPDATE delivery_outbox SET state='pending',last_error_code=NULL,updated_at=?1 WHERE ${own} AND ${resting}
      AND next_attempt_at>?1 AND NOT (${restored}) AND NOT (${unwanted})`,
    `UPDATE delivery_outbox SET last_error_code=CASE WHEN ${restored} THEN 'restored_historical_command' WHEN next_attempt_at<=?1 THEN 'reminder_time_passed' ELSE '${remindersOff}' END,updated_at=?1
      WHERE ${own} AND ${resting}`,
  ]).map(sql => binding.prepare(sql).bind(now, bookingId, occurrenceId)));
}

/** Offsets already elapsed at claim time are never scheduled. Commands hold no answer copy. */
export function reminderStatements(binding: D1Database, bookingId: string, occurrenceId: string, emails: BookingEmail[], now: string) {
  return emails.filter(email => !email.guest && !email.handedOver).flatMap((email) => {
    const admission = operatorRecipientAdmission(email);
    return reminderOffsets.map((offsetMinutes) => binding.prepare(`
    INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
    SELECT ?, 'reminder', ?, b.id, o.id, NULL, ?, 'pending', 0, strftime('%Y-%m-%dT%H:%M:%fZ', o.start_at, ?), ?, ?
    FROM bookings b JOIN booking_occurrences o ON o.id = b.current_occurrence_id
    WHERE b.id = ? AND o.id = ? AND b.state IN ('confirmed', 'rescheduled')
      AND strftime('%Y-%m-%dT%H:%M:%fZ', o.start_at, ?) > ? AND ${admission.sql}
    ON CONFLICT(idempotency_key) DO NOTHING
  `).bind(createId(), `booking:${bookingId}:occurrence:${occurrenceId}:reminder:${offsetMinutes}:${email.recipientRole}:${email.to.toLowerCase()}`,
    JSON.stringify({ to: email.to, recipientRole: email.recipientRole, ...(email.operatorAccess ? { operatorAccess: email.operatorAccess } : {}), ...(email.personAccess ? { personAccess: email.personAccess } : {}), ...(email.recipientRole === "invitee" && email.manageUrl ? { manageUrl: email.manageUrl } : {}) }),
    `-${offsetMinutes} minutes`, now, now, bookingId, occurrenceId, `-${offsetMinutes} minutes`, now, ...admission.params));
  });
}

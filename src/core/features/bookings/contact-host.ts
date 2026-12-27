import { operatorRecipientAdmission } from "../delivery/mail";
import { createId } from "../../shared/ids";
import { noAddress, shownAddress } from "../../shared/no-address";
import { personOfBooking } from "../../shared/people-sql";
import type { BookingRecord } from "./types";

/** The client's newest message to the host and how far it got, so that a return visit does not leave them guessing. */
export async function lastHostMessage(binding: D1Database, bookingId: string) {
  const row = await binding.prepare(`SELECT created_at AS at,MAX(state='succeeded') AS sent,MIN(state='failed') AS failed FROM delivery_outbox
    WHERE booking_id=?1 AND idempotency_key LIKE 'booking:'||?1||':contact:%' GROUP BY created_at ORDER BY created_at DESC LIMIT 1`).bind(bookingId).first<{ at: string; sent: number; failed: number }>();
  return row ? { at: row.at, state: row.sent ? "sent" as const : row.failed ? "failed" as const : "waiting" as const } : undefined;
}

/** A direct message is separate from booking notices: it neither changes the occurrence nor creates reminders.
 *  Where the mail service sets no Reply-To (`replies` false), the letter gives the client's address to write to instead. */
export async function contactHost(binding: D1Database, booking: BookingRecord, key: string, message: string | undefined, now: string, replies: boolean) {
  const recipient = await binding.prepare(`SELECT projection.id, account.email, projection.access_generation AS generation
    FROM operator_setup_identity identity JOIN oa_operators account ON account.id=identity.operator_id
    JOIN operators projection ON projection.id=account.id
    WHERE identity.singleton_key='default' AND account.status='active' AND projection.removed_at IS NULL
      AND projection.erased_at IS NULL AND projection.normalized_email=lower(trim(account.email))`)
    .first<{ id: string; email: string; generation: number }>();
  if (!recipient) throw new Error("No active host can receive the message.");
  // An added person hears from their own client too, where they hear about the booking, until they leave.
  const person = await binding.prepare(`SELECT id,notice_email AS email FROM api_hosts WHERE id=${personOfBooking("?")} AND handle IS NOT NULL AND removed_at IS NULL AND notice_email IS NOT NULL`)
    .bind(booking.id).first<{ id: string; email: string }>();
  const recipients = [{ id: recipient.id, email: recipient.email, access: { operatorAccess: { id: recipient.id, generation: recipient.generation } } },
    ...(person && person.email.trim().toLowerCase() !== recipient.email.trim().toLowerCase() ? [{ ...person, access: { personAccess: { id: person.id } } }] : [])];
  const answer = noAddress(booking.inviteeEmail) ? "" : replies ? "\n\nYour reply to this email goes to the client."
    : `\n\nA reply to this email does not reach the client. Write to ${booking.inviteeEmail}.`;
  await binding.batch(recipients.map(recipient => {
    const email = { messageKind: "host_contact", to: recipient.email, recipientRole: "operator" as const, ...recipient.access,
      ...(!replies || noAddress(booking.inviteeEmail) ? {} : { replyTo: booking.inviteeEmail }), subject: `Message about ${booking.eventTitle}`,
      text: `${booking.inviteeName} (${shownAddress(booking.inviteeEmail)}) contacted the host about ${booking.eventTitle}.\nBooking: ${booking.id}\n${message || "Please contact me about changing this booking."}${answer}` };
    const admission = operatorRecipientAdmission(email);
    return binding.prepare(`INSERT INTO delivery_outbox (id,kind,idempotency_key,booking_id,occurrence_id,request_id,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
      SELECT ?,'mail_send',?,?,NULL,NULL,?,'pending',0,?,?,? WHERE ${admission.sql}
      ON CONFLICT(idempotency_key) DO NOTHING`)
      .bind(createId(), `booking:${booking.id}:contact:${key}:${recipient.id}`, booking.id, JSON.stringify(email), now, now, now, ...admission.params);
  }));
}

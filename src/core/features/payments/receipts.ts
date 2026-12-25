import { operatorRecipientAdmission, renderBrandedMail } from "../delivery/mail";
import { formatMoney, type Currency } from "../../shared/currency";
import { createId, nowIso } from "../../shared/ids";
import { nameAndAddress, noAddress } from "../../shared/no-address";

export type ReceiptKind = "payment" | "deposit" | "balance" | "invoice" | "late_cancel_fee" | "no_show_fee";
export type ReceiptPayment = { ref: string; kind: ReceiptKind; amountCents: number; currency: Currency; taxCents: number; taxSummary: string | null; paidAt: string };
export type ReceiptBooking = { id: string; inviteeName: string; inviteeEmail: string; eventTitle: string; startAt: string; hostTimezone: string; inviteeTimezone: string; manageUrl?: string };
type Recipient = { to: string; recipientRole: "invitee" | "operator"; operatorAccess?: { id: string; generation: number } };

const labels: Record<ReceiptKind, string> = { payment: "Payment", deposit: "Deposit", balance: "Balance", invoice: "Invoice payment", late_cancel_fee: "Late-cancellation fee", no_show_fee: "No-show fee" };
const instant = (value: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(value));

/** PAY-005: one receipt per payment, carrying the host's business name, the amount, its sales tax and the Stripe
 * reference, to the invitee and the booking's host recipients (NOTIFY-008) only. It is queued in the transaction
 * that records the payment, keyed by the payment reference, so a repeated signed event queues nothing more. */
export function receiptStatements(db: D1Database, booking: ReceiptBooking, payment: ReceiptPayment, businessName: string, operators: Array<{ id: string; email: string; generation: number }>): D1PreparedStatement[] {
  const recipients: Recipient[] = [...(noAddress(booking.inviteeEmail) ? [] : [{ to: booking.inviteeEmail, recipientRole: "invitee" as const }]), ...operators.map(operator => ({ to: operator.email, recipientRole: "operator" as const, operatorAccess: { id: operator.id, generation: operator.generation } }))];
  const now = nowIso(), paid = formatMoney(payment.amountCents, payment.currency);
  // Sales tax is the United States' own. Elsewhere Dial works out no tax, and saying "none" would read as a statement about VAT.
  const tax = payment.taxCents > 0 ? `${formatMoney(payment.taxCents, payment.currency)} included${payment.taxSummary ? ` (${payment.taxSummary})` : ""}` : payment.currency === "usd" ? "None" : undefined;
  return recipients.map(recipient => {
    const zone = recipient.recipientRole === "invitee" ? booking.inviteeTimezone : booking.hostTimezone;
    const amount = `${labels[payment.kind]}: ${paid} paid`;
    const facts = [
      { label: "Business", value: businessName }, { label: labels[payment.kind], value: `${paid} paid` },
      ...(tax ? [{ label: "Sales tax", value: tax }] : []),
      { label: "Stripe reference", value: payment.ref }, { label: "Paid", value: instant(payment.paidAt, zone) },
      { label: "Booking", value: `${booking.eventTitle} · ${instant(booking.startAt, zone)}` },
      ...(recipient.recipientRole === "operator" ? [{ label: "Invitee", value: nameAndAddress(booking.inviteeName, booking.inviteeEmail) }] : []),
    ];
    const manageUrl = recipient.recipientRole === "invitee" ? booking.manageUrl : undefined;
    const text = [`Receipt from ${businessName}`, amount, ...(tax ? [`Sales tax: ${tax === "None" ? "none" : tax}`] : []), `Stripe reference: ${payment.ref}`, `Paid: ${instant(payment.paidAt, zone)}`, `Booking: ${booking.eventTitle} · ${instant(booking.startAt, zone)}`,
      ...(recipient.recipientRole === "operator" ? [`Invitee: ${nameAndAddress(booking.inviteeName, booking.inviteeEmail)}`] : []), ...(manageUrl ? [`View your booking: ${manageUrl}`] : [])].join("\n");
    const html = renderBrandedMail({ businessName, heading: "Receipt", intro: `${amount} to ${businessName}.`, facts, actions: manageUrl ? [{ label: "View your booking", href: manageUrl }] : [] });
    // The booking link rides in the body only: a receipt belongs to the booking, not to one of its times, so it is
    // not re-pointed at a later occurrence's capability the way change mails are.
    // PUBLIC-006: the invitee pays a balance or an invoice themselves, so its receipt answers them. A fee is charged to them.
    const paidByInvitee = recipient.recipientRole === "invitee" && (payment.kind === "balance" || payment.kind === "invoice");
    const email = { messageKind: "receipt", to: recipient.to, recipientRole: recipient.recipientRole, ...(paidByInvitee ? { inviteeActedAt: payment.paidAt } : {}), ...(recipient.operatorAccess ? { operatorAccess: recipient.operatorAccess } : {}), subject: `Receipt: ${paid} paid to ${businessName}`, text, html };
    const admission = operatorRecipientAdmission(email);
    return db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
      SELECT ?, 'mail_send', ?, ?, NULL, NULL, ?, 'pending', 0, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?) AND ${admission.sql} ON CONFLICT(idempotency_key) DO NOTHING`)
      .bind(createId(), `booking:${booking.id}:receipt:${payment.ref}:${recipient.recipientRole}:${recipient.to.toLowerCase()}`, booking.id, JSON.stringify(email), now, now, now, booking.id, ...admission.params);
  });
}

/** PAY-003: the client hears once that Stripe confirmed a refund. It runs right after the statement that settles the
 * refund, so a repeated event queues nothing. A cancellation letter still waiting says it instead: its sums are read
 * when it is sent. */
export function refundMailStatements(db: D1Database, booking: ReceiptBooking, refund: { id: string; ref: string; amountCents: number; currency: Currency }, businessName: string): D1PreparedStatement[] {
  if (noAddress(booking.inviteeEmail)) return [];
  const now = nowIso(), amount = `${formatMoney(refund.amountCents, refund.currency)} refunded`, when = `${booking.eventTitle} · ${instant(booking.startAt, booking.inviteeTimezone)}`;
  const intro = `${businessName} refunded ${formatMoney(refund.amountCents, refund.currency)} to the card or account you paid with. Your bank may take a few days to show it.`;
  const text = [intro, `Stripe reference: ${refund.ref}`, `Booking: ${when}`, ...(booking.manageUrl ? [`View your booking: ${booking.manageUrl}`] : [])].join("\n");
  const html = renderBrandedMail({ businessName, heading: "Refund", intro, facts: [{ label: "Refund", value: amount }, { label: "Stripe reference", value: refund.ref }, { label: "Booking", value: when }],
    actions: booking.manageUrl ? [{ label: "View your booking", href: booking.manageUrl }] : [] });
  const email = { messageKind: "receipt", to: booking.inviteeEmail, recipientRole: "invitee", subject: `Refund: ${formatMoney(refund.amountCents, refund.currency)} from ${businessName}`, text, html };
  return [db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
    SELECT ?, 'mail_send', ?, ?, NULL, NULL, ?, 'pending', 0, ?, ?, ? WHERE changes() = 1 AND NOT EXISTS (SELECT 1 FROM delivery_outbox WHERE booking_id = ? AND state = 'pending'
      AND json_extract(payload_json, '$.messageKind') = 'cancellation' AND json_extract(payload_json, '$.recipientRole') = 'invitee' AND json_type(payload_json, '$.wireMail') IS NULL) ON CONFLICT(idempotency_key) DO NOTHING`)
    .bind(createId(), `booking:${booking.id}:refund:${refund.id}:invitee`, booking.id, JSON.stringify(email), now, now, now, booking.id)];
}

/** The booking and recipients a later payment's receipt goes to, read when the payment settles. */
export async function receiptAudience(db: D1Database, bookingId: string) {
  const booking = await db.prepare(`SELECT b.id, b.invitee_name AS inviteeName, b.invitee_email AS inviteeEmail, b.event_title AS eventTitle, o.start_at AS startAt, b.host_timezone AS hostTimezone, b.invitee_timezone AS inviteeTimezone
    FROM bookings b JOIN booking_occurrences o ON o.id = b.current_occurrence_id WHERE b.id = ?`).bind(bookingId).first<ReceiptBooking>();
  if (!booking) return undefined;
  const mail = await db.prepare("SELECT json_extract(payload_json, '$.manageUrl') AS manageUrl FROM delivery_outbox WHERE booking_id = ? AND json_extract(payload_json, '$.recipientRole') = 'invitee' AND json_type(payload_json, '$.manageUrl') = 'text' ORDER BY updated_at DESC LIMIT 1").bind(bookingId).first<{ manageUrl: string }>();
  return { booking: { ...booking, ...(mail ? { manageUrl: mail.manageUrl } : {}) }, operators: await receiptOperators(db) };
}

export async function receiptOperators(db: D1Database) {
  return (await db.prepare("SELECT id, email, access_generation AS generation FROM operators WHERE removed_at IS NULL ORDER BY created_at").all<{ id: string; email: string; generation: number }>()).results;
}

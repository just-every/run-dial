import { operatorRecipientAdmission, renderBrandedMail } from "../delivery/mail";
import type { BookingClaim } from "../bookings";
import { formatMoney } from "../../shared/currency";
import { createId, nowIso } from "../../shared/ids";
import { foldCase } from "../../shared/case-fold.mjs";
import { pendingRefundKey, pendingRefundParams } from "./pending-refund";
import type { PaymentHold } from "./repository";
import { StripeApiError, type StripeApi } from "./stripe-api";

/** PAY-001: a payment whose time could not be booked goes back in full. The hold's own key makes the refund
 * once-only. Without Stripe's acceptance this throws, so Stripe sends its event again or the next sweep repeats it. */
export async function refundUnbooked(api: StripeApi, hold: PaymentHold, paymentIntentId: string) {
  try {
    const refund = await api.createRefund(hold.accountId, pendingRefundParams(paymentIntentId, hold.amountCents), pendingRefundKey(hold.id));
    if (!["succeeded", "pending", "requires_action"].includes(refund.status)) throw new Error("unbooked_refund_refused");
  } catch (error) {
    if (!(error instanceof StripeApiError) || error.code !== "charge_already_refunded") throw error;
  }
}

/** Tells the payer, while their request is still known, and the owners that the payment went back. The owners' mail
 * names no client: no booking exists that would take it along when the client is erased. */
export function unbookedNotices(db: D1Database, hold: PaymentHold, claim: BookingClaim | undefined, businessName: string, owners: Array<{ id: string; email: string; generation: number }>) {
  const now = nowIso(), amount = formatMoney(hold.amountCents, hold.currency),heading = `Payment refunded: ${amount}`;
  const at = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(hold.startAt)) + ` (${timeZone})`;
  const mail = (intro: string, time: string) => {
    const facts = [...(claim ? [{ label: "Event", value: claim.event.title }] : []), { label: "Time", value: time }, { label: "Stripe reference", value: hold.checkoutSessionId ?? "" }];
    return { messageKind: "receipt", subject: heading, text: [intro, ...facts.map(fact => `${fact.label}: ${fact.value}`)].join("\n"), html: renderBrandedMail({ businessName, heading, intro, facts }) };
  };
  const operators = owners.map(({ id, email, generation }) => ({ to: email, recipientRole: "operator" as const, operatorAccess: { id, generation },
    ...mail(`A client paid ${amount}, but the time could no longer be booked. No booking was made, and Dial asked Stripe to refund the payment in full.`, at(claim?.hostTimezone ?? "UTC")) }));
  const payer = claim ? [{ to: claim.invitee.email, recipientRole: "invitee" as const, inviteeActedAt: now,
    ...mail(`Your payment of ${amount} arrived, but the time could no longer be booked. No booking was made, and ${businessName} refunds the payment in full to the card or account that paid.`, at(claim.selection.inviteeTimezone)) }] : [];
  return [...payer, ...operators].map(email => {
    const admission = operatorRecipientAdmission(email);
    return db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
      SELECT ?, 'mail_send', ?, ?, 'pending', 0, ?, ?, ? WHERE ${admission.sql} AND EXISTS (SELECT 1 FROM payment_holds WHERE id = ? AND state = 'unbookable')
        AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email = ?) ON CONFLICT(idempotency_key) DO NOTHING`)
      .bind(createId(), `payment-unbooked:${hold.id}:${email.to.toLowerCase()}`, JSON.stringify(email), now, now, now, ...admission.params, hold.id, email.recipientRole === "invitee" ? foldCase(email.to.trim()) : "");
  });
}

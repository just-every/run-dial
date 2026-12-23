import { isCurrency } from "../../shared/currency";
import type { StripeEvent } from "./approval-state";
import type { StripeApi } from "./stripe-api";

/** How much of a purchase's price went back to its buyer at Stripe: `all`, `part` or null. The record sits beside the
 * purchase's other signed events, under the charge or dispute that returned the money. `e` is the purchase. */
export const returnedMoney = `CASE WHEN EXISTS(SELECT 1 FROM payment_entitlement_events v WHERE v.entitlement_id=e.id AND substr(v.id,1,13)='returned:all:') THEN 'all'
  WHEN EXISTS(SELECT 1 FROM payment_entitlement_events v WHERE v.entitlement_id=e.id AND substr(v.id,1,14)='returned:part:') THEN 'part' END`;

/** A package or gift certificate whose whole price went back to the buyer, by a refund or a lost dispute, ends then: no
 * new booking can use it, and visits already booked stay. A part of the price returned is recorded for the host and
 * leaves the credit usable. Undefined means the charge bought no credit here. */
export async function receiveReturn(db: D1Database, live: () => Promise<{ api: StripeApi; accountId: string } | { refusal: string }>, clock: () => Promise<Date>, event: StripeEvent) {
  const object = event.data.object, dispute = event.type === "charge.dispute.closed";
  if (event.type !== "charge.refunded" && !(dispute && object.status === "lost")) return undefined;
  const cents = Number(dispute ? object.amount : object.amount_refunded);
  if (typeof object.payment_intent !== "string" || typeof object.id !== "string" || !Number.isInteger(cents) || cents <= 0 || !isCurrency(object.currency)) return undefined;
  const intent = object.payment_intent;
  if (await db.prepare("SELECT 1 FROM booking_payments WHERE payment_intent_id=? UNION ALL SELECT 1 FROM payment_movements WHERE processor_ref=? LIMIT 1").bind(intent, intent).first()) return undefined;
  const stripe = await live();
  if ("refusal" in stripe || stripe.accountId !== event.account) return undefined;
  const session = await stripe.api.checkoutSessionForIntent(stripe.accountId, intent);
  const purchase = session && await db.prepare("SELECT id, amount_cents AS amountCents FROM payment_entitlements WHERE checkout_session_id=? AND account_id=? AND currency=? AND kind<>'membership'").bind(session.id, stripe.accountId, object.currency).first<{ id: string; amountCents: number }>();
  if (!purchase) return undefined;
  const all = cents >= purchase.amountCents, now = (await clock()).toISOString();
  await db.batch([
    db.prepare("INSERT INTO payment_entitlement_events(id,entitlement_id,created_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING").bind(`returned:${all ? "all" : "part"}:${object.id}`, purchase.id, now),
    ...(all ? [db.prepare("UPDATE payment_entitlements SET expires_at=?,updated_at=? WHERE id=? AND expires_at>?").bind(now, now, purchase.id, now)] : []),
  ]);
  return { kind: "processed" as const };
}

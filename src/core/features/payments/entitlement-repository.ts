import { currencyCode, minimumText, type Currency } from "../../shared/currency";
import { createId } from "../../shared/ids";
import { movedAfterWindow } from "./late-move";
import { returnedMoney } from "./entitlement-returns";
export type Entitlement = {id:string;currency:Currency;product_id:string;event_type_id:string;kind:"package"|"membership"|"gift";is_coupon:number;name?:string;available_balance?:number;sessions:number;balance:number;amount_cents:number;purchaser_email_folded:string;code_hash:string;purchase_key:string;checkout_session_id:string|null;account_id:string;subscription_id:string|null;state:string;expires_at:string;period_start:string|null;period_end:string|null;last_event_at:number};
export type Redemption = {id:string;units:number;at:string;freeWindowHours:number|null;discountCents?:number};
// A payment hold reserves credit before Checkout opens. Its own conversion excludes that reservation.
export const reservedCredit = "COALESCE((SELECT sum(CAST(json_extract(h.claim_json,'$.entitlement.units') AS INTEGER)) FROM payment_holds h WHERE h.state IN ('held','processing') AND json_extract(h.claim_json,'$.entitlement.id')=e.id AND h.id<>?),0)";
export function entitlementGuard(id:string, units:number, eventId:string, now:string, ownHold = "") {
 return {sql:`EXISTS(SELECT 1 FROM payment_entitlements e WHERE e.id=? AND e.event_type_id=? AND e.state='active' AND e.balance-${reservedCredit}>=? AND e.expires_at>? AND (e.kind<>'membership' OR (e.period_start<=? AND e.period_end>?)) AND NOT EXISTS(SELECT 1 FROM person_erasure_locks l WHERE l.email=e.purchaser_email_folded))`,params:[id,eventId,ownHold,units,now,now,now]};
}
export function redeemStatements(db:D1Database,bookingId:string,redemption:Redemption,now:string) {
 now=redemption.at;
 return [
  db.prepare("INSERT INTO payment_redemptions(id,entitlement_id,booking_id,units,free_window_hours,discount_cents,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM bookings WHERE id=?) ON CONFLICT(booking_id) DO NOTHING").bind(createId(),redemption.id,bookingId,redemption.units,redemption.freeWindowHours,redemption.discountCents??0,now,now,bookingId),
  db.prepare("UPDATE payment_entitlements SET balance=balance-?,updated_at=? WHERE id=? AND changes()=1 AND EXISTS(SELECT 1 FROM payment_redemptions WHERE booking_id=? AND entitlement_id=? AND created_at=?)").bind(redemption.units,now,redemption.id,bookingId,redemption.id,now),
 ];
}
/** The rule for giving a credit back when the client cancels, for the redemption `r`, its credit `e` and the occurrence `o`. One `?`: the time of cancelling. */
const insideWindow=`r.free_window_hours IS NOT NULL AND (julianday(o.start_at)-julianday(?))*24>=r.free_window_hours AND NOT ${movedAfterWindow("r.booking_id","r.free_window_hours")}`;
const period="(e.kind<>'membership' OR r.created_at>=e.period_start)";
/** Whether the client's cancelling now would give back what the credit paid for this booking. */
export async function creditReturnsNow(db:D1Database,bookingId:string,now:string) {
 return Boolean(await db.prepare(`SELECT 1 FROM payment_redemptions r JOIN payment_entitlements e ON e.id=r.entitlement_id JOIN bookings b ON b.id=r.booking_id JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE r.booking_id=? AND r.restored_at IS NULL AND ${period} AND ${insideWindow}`).bind(bookingId,now).first());
}
/** Which kind of credit paid for a booking, and whether a cancellation has given it back. */
export async function creditFate(db:D1Database,bookingId:string) {
 const row=await db.prepare("SELECT e.kind,e.is_coupon AS coupon,r.restored_at IS NOT NULL AS returned FROM payment_redemptions r JOIN payment_entitlements e ON e.id=r.entitlement_id WHERE r.booking_id=?").bind(bookingId).first<{kind:Entitlement["kind"];coupon:number;returned:number}>();
 return row?{kind:row.coupon?"coupon" as const:row.kind,returned:row.returned===1}:undefined;
}
/** Only a winning eligible cancellation credits an un-restored redemption. Renewals never regain an old period's unit.
 * A client's own move does not reopen a free window that had closed. */
export function restoreEntitlementStatements(db:D1Database,bookingId:string,now:string,host:boolean) {
 const eligible=`EXISTS(SELECT 1 FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.id=r.booking_id AND b.state='cancelled' AND b.cancelled_at=? AND (?=1 OR (${insideWindow})))`;
 return [
  db.prepare(`UPDATE payment_entitlements AS e SET balance=balance+COALESCE((SELECT sum(r.units) FROM payment_redemptions r WHERE r.entitlement_id=e.id AND r.booking_id=? AND r.restored_at IS NULL AND ${period} AND ${eligible}),0),updated_at=? WHERE EXISTS(SELECT 1 FROM payment_redemptions r WHERE r.entitlement_id=e.id AND r.booking_id=? AND r.restored_at IS NULL)`)
   .bind(bookingId,now,host?1:0,now,now,bookingId),
  db.prepare(`UPDATE payment_redemptions AS r SET restored_at=?,updated_at=? WHERE booking_id=? AND restored_at IS NULL AND ${eligible}`).bind(now,now,bookingId,now,host?1:0,now),
 ];
}
export type CreditSale = {id:string;eventTypeId:string;kind:"package"|"gift";name:string;email:string;amountCents:number;currency:Currency;paidAt:string;checkoutRef:string|null;returned:"all"|"part"|null};
/** One row for each package and gift certificate whose payment Stripe confirmed. Coupons are free, and Dial holds no
 * amount for a membership's renewals, so neither is here. A restored Dial has no payment events; a sale then keeps the
 * time its purchase began. */
export const creditSales = `SELECT e.id,e.event_type_id AS eventTypeId,e.kind,p.name,e.purchaser_email_folded AS email,e.amount_cents AS amountCents,e.currency,
  COALESCE((SELECT MIN(v.created_at) FROM payment_entitlement_events v WHERE v.entitlement_id=e.id),e.created_at) AS paidAt,e.checkout_session_id AS checkoutRef,${returnedMoney} AS returned
 FROM payment_entitlements e JOIN payment_products p ON p.id=e.product_id WHERE e.is_coupon=0 AND e.kind<>'membership' AND (e.state='active' OR EXISTS(SELECT 1 FROM payment_entitlement_events v WHERE v.entitlement_id=e.id))`;
export function entitlementSummary(row:Entitlement) { return {id:row.id,kind:row.is_coupon?"coupon" as const:row.kind,name:row.name,eventTypeId:row.event_type_id,balance:row.available_balance??row.balance,unit:row.is_coupon?"uses":row.kind==="gift"?`${currencyCode(row.currency)} cents`:"sessions",currency:row.currency,state:row.state,expiresAt:row.expires_at,periodEnd:row.period_end}; }
/** What a client reads when a credit cannot be used for a price in `currency`. */
export function creditRefusal(result:{reason:string;balance:number;expiresAt?:string},currency:Currency) {
 if(result.reason==="credit_not_found")return "This code opens no credit for this appointment. A code belongs to one appointment type with one person, so check where yours belongs and that it is complete. You can also have a code sent to the email address the credit belongs to: that one works for one hour and only with that address. If you are not sure, ask the host before you pay.";
 if(result.reason==="credit_code_required")return "Enter your redemption code, or have a code sent to the email address the credit belongs to. A code from an email works for one hour and only with that address.";
 const why=result.reason==="credit_remainder_below_minimum"?`Stripe requires a remaining payment of at least ${minimumText(currency)}. Use another credit or remove it. `:result.reason==="credit_other_currency"?`This credit is in another currency than the price, which is in ${currencyCode(currency)}. `:"";
 return `${why}This appointment credit cannot be used. Remaining balance: ${result.balance}.${result.expiresAt?` Expired: ${result.expiresAt}.`:""}`;
}

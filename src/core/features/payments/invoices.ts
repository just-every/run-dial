import branding from "../../../branding.json";
import { formatMoney, type Currency } from "../../shared/currency";
import { createId, nowIso } from "../../shared/ids";
import type { BookingRecord } from "../bookings";
import type { Entitlements } from "./entitlements";
import { ledger } from "./ledger";
import { Reconciliation } from "./reconciliation";
import { visitBilling } from "./visit-billing";
import { priceForDuration } from "./pricing";
import type { MoneyRepository } from "./money-repository";
import type { MoneyService } from "./money-service";
import { staleAfterMs } from "./cancellation-voids";
import { payable, refusedForGood } from "./invoice-lookup";
import { recoverInvoice } from "./invoice-recovery";
import { dueInDays, writeInvoice } from "./invoice-writing";
import { unanswered, type Movement, type MovementsRepository } from "./movements-repository";
import type { PaymentsRepository } from "./repository";
import { StripeApiError, type StripeApi } from "./stripe-api";
import { calculateTax, type BillingAddress } from "./tax";

function byBooking<T extends { bookingId: string }>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.bookingId);
    if (group) group.push(row);
    else groups.set(row.bookingId, [row]);
  }
  return groups;
}

const unavailable = (reason: string, message: string) => ({ kind: "not_eligible" as const, reason, message });
export type InvoiceView = { id: string; number: string | null; url: string; amountCents: number; currency: Currency; taxCents: number; taxSummary: string | null; status: Movement["status"] };

/** PAY-005 (D6): a host invoices a confirmed booking that was not paid upfront, for its duration's price plus sales
 * tax when Stripe Tax is on. Stripe hosts the invoice and its payment page; only Stripe marks it paid, by its signed
 * `invoice.paid` or in its answer when Dial looks the invoice up, and issuing again returns the same invoice. */
export class InvoiceService {
  constructor(private readonly db: D1Database, private readonly payments: PaymentsRepository, private readonly money: MoneyRepository, private readonly movements: MovementsRepository, private readonly service: MoneyService, private readonly entitlements: Entitlements) {}

  /** The operator list already includes the first payment and desk notes. Load later money by page, never one
   * money detail (including its private balance link) per visit. Use the same refund rules as the booking record. */
  async forVisits(bookings: BookingRecord[]) {
    const ids = bookings.map(b => b.id);
    const [credited, movements, snapshots, facts] = await Promise.all([
      this.entitlements.redeemed(ids), this.movements.forBookings(ids), this.money.snapshots(ids), new Reconciliation(this.db).factsForBookings(ids),
    ]);
    const moved = byBooking(movements), reconciled = byBooking(facts);
    return new Map(bookings.map(booking => {
      const rows = moved.get(booking.id) ?? [], snapshot = snapshots.get(booking.id), reconciliation = reconciled.get(booking.id) ?? [];
      const summary = ledger(booking.payment, snapshot, rows, booking.state === "cancelled", reconciliation);
      return [booking.id, visitBilling(booking, credited.has(booking.id), { movements: rows, snapshot, reconciliation, ledger: summary })];
    }));
  }

  private async check(booking: BookingRecord, resuming?: string) {
    const credited = await this.entitlements.redeemed([booking.id]);
    // An explicit retry can finish its own draft only if every other billing check still passes.
    const money = resuming && booking.money
      ? { ...booking.money, movements: booking.money.movements.filter(row => row.id !== resuming) }
      : booking.money;
    const { reason, next } = visitBilling(booking, credited.has(booking.id), money);
    if (booking.state === "cancelled" && reason !== "dial_invoice") return unavailable("booking_cancelled", "A cancelled booking cannot be invoiced.");
    if (reason) return unavailable(reason, next);
    const price = booking.eventTypeId ? await this.payments.eventPrice(booking.eventTypeId) : undefined;
    const priceCents = price && priceForDuration(price, booking.durationMinutes);
    if (!price || priceCents === undefined) return unavailable("not_priced", "This booking's event type and duration have no price.");
    if (booking.money?.snapshot && booking.money.snapshot.currency !== price.currency) {
      return unavailable("agreed_in_other_currency", "The agreed currency differs from today's price. Check the original terms before billing.");
    }
    return { kind: "available" as const, priceCents, currency: price.currency };
  }

  async offer(booking: BookingRecord) {
    const result = await this.check(booking);
    if (result.kind === "not_eligible") {
      const explain = result.reason !== "booking_cancelled" && result.reason !== "not_priced";
      const invoiceLookup = booking.state !== "cancelled" && booking.money?.movements.some(unanswered);
      return { invoiceOffer: null, ...(explain ? { invoiceNote: result.message } : {}), ...(invoiceLookup ? { invoiceLookup } : {}) };
    }
    return { invoiceOffer: { priceCents: result.priceCents, currency: result.currency, taxRequired: (await this.money.settings()).taxEnabled } };
  }

  /** The route loads the current operator record on every POST, even for a form left open before a desk payment. An
   * invoice whose answer was lost is looked up at Stripe first: what Stripe holds is taken over, and only what it lacks
   * is made, under the first attempt's own keys. */
  async issue(booking: BookingRecord, operatorId: string, address?: BillingAddress, shown: { currency?: string; priceCents?: number } = {}) {
    const bookingId = booking.id;
    const existing = booking.money?.movements.find(movement => movement.kind === "invoice");
    if (existing?.invoiceId && existing.invoiceUrl && existing.status !== "failed") return { kind: "issued" as const, invoice: view(existing), reused: true };
    const started = existing && booking.state !== "cancelled" && unanswered(existing) ? existing : undefined;
    const found = started && await this.lookUp(started);
    if (found && "refusal" in found) return { kind: "refused" as const, reason: found.refusal };
    if (found?.kind === "unknown") return { kind: "failed" as const, reason: "invoice_unknown" };
    if (found?.kind === "ready" && found.movement.status === "succeeded") return { kind: "issued" as const, invoice: view(found.movement), reused: true };
    if (found?.kind === "voided") return unavailable("dial_invoice", "This invoice was voided at Stripe. Check the payment history with the owner.");
    const result = await this.check(booking, started && (found?.kind === "ready" || resumable(started)) ? started.id : undefined);
    if (result.kind === "not_eligible") return result;
    const { priceCents, currency: quotedCurrency } = result, current = formatMoney(priceCents, quotedCurrency);
    const settings = await this.money.settings({ bookingId });
    const businessName = settings.businessName ?? settings.hostName ?? branding.name;
    if (started && (started.currency !== quotedCurrency || started.amountCents - started.taxCents !== priceCents)) {
      const first = formatMoney(started.amountCents, started.currency);
      return unavailable("dial_invoice", found?.kind === "ready" ? `Stripe holds the first invoice, for ${first}, and the price is ${current} now. It was not emailed. Settle it in Stripe with the owner.`
        : `The first invoice was started for ${first}, and the price is ${current} now. Check it in Stripe with the owner.`);
    }
    if (found?.kind === "ready") return this.send(booking, found.movement, businessName);
    if (shown.currency !== undefined && shown.currency !== quotedCurrency) return unavailable("price_currency_changed", "The price is in another currency now. Reload this booking and check it before you send the invoice.");
    if (!started && (shown.currency !== undefined || shown.priceCents !== undefined) && shown.priceCents !== priceCents) return unavailable("price_changed", `The price is ${current} now. Nothing was sent. Check the new price before you issue the invoice.`);
    if (!started && settings.taxEnabled && !address) return { kind: "address_required" as const };
    const live = await this.service.live();
    if ("refusal" in live) return { kind: "refused" as const, reason: live.refusal };
    const movement = started ?? await this.reserve(booking, operatorId, priceCents, quotedCurrency, live, settings.taxEnabled ? address : undefined);
    if (!movement) return unavailable("booking_changed", "The booking or its payments changed. Reload the booking and check for an existing invoice.");
    let customerId = await this.movements.customerOf(movement.id);
    try {
      if (!customerId) {
        customerId = (await live.api.createCustomer(live.accountId, { email: booking.inviteeEmail, name: booking.inviteeName.slice(0, 200), "metadata[dial_booking_id]": bookingId,
          ...(address ? { "address[line1]": address.line1, ...(address.line2 ? { "address[line2]": address.line2 } : {}), "address[city]": address.city, "address[state]": address.state, "address[postal_code]": address.postalCode, "address[country]": address.country } : {}) }, `dial-invoice-${movement.id}-customer`)).id;
        await this.movements.attachCustomer(movement.id, customerId);
      }
      const invoice = await writeInvoice(live, this.movements, movement, customerId, found?.kind === "draft" ? found.invoice : undefined,
        { invoice: `${booking.eventTitle} with ${businessName}`, visit: `${booking.eventTitle} (${booking.durationMinutes} minutes)` });
      if (!payable(invoice, movement)) {
        await live.api.voidInvoice(live.accountId, invoice.id, `dial-invoice-${movement.id}-void`);
        await this.movements.fail(movement.id, "invoice_amount_mismatch");
        return { kind: "failed" as const, reason: "invoice_amount_mismatch" };
      }
      if (!await this.movements.attachInvoice(movement.id, { id: invoice.id, number: invoice.number, url: invoice.hosted_invoice_url })) {
        await this.service.afterCancellation(bookingId);
        return unavailable("booking_changed", "The booking changed while its invoice was written. Reload the booking.");
      }
      return await this.send(booking, (await this.movements.get(movement.id))!, businessName);
    } catch (error) {
      // An answer that was lost may still have made the invoice. Only Stripe's refusal, with nothing made, is a failure.
      const held = customerId ? await recoverInvoice(live.api, this.movements, this.service, movement) : { kind: "none" as const };
      if (held.kind === "ready") return held.movement.status === "succeeded" ? { kind: "issued" as const, invoice: view(held.movement), reused: true } : this.send(booking, held.movement, businessName);
      if (refusedForGood(error) && held.kind !== "unknown") {
        if (!customerId) await this.movements.customerRefused(movement.id);
        await this.movements.fail(movement.id, error.code);
      }
      return { kind: "failed" as const, reason: error instanceof StripeApiError ? error.code : "stripe_unavailable" };
    }
  }

  private async lookUp(started: Movement) {
    const live = await this.service.live();
    if ("refusal" in live) return live;
    return live.accountId === started.accountId ? recoverInvoice(live.api, this.movements, this.service, started) : { kind: "unknown" as const };
  }

  /** One mail for one invoice, however often it is asked for. */
  private async send(booking: BookingRecord, movement: Movement, businessName: string) {
    const invoice = view(movement);
    await this.db.batch([invoiceMail(this.db, booking, invoice, businessName)]);
    return { kind: "issued" as const, invoice, reused: false };
  }

  private async reserve(booking: BookingRecord, operatorId: string, priceCents: number, quotedCurrency: Currency, live: { accountId: string; api: StripeApi }, address?: BillingAddress) {
    const bookingId = booking.id;
    const tax = address ? await calculateTax(live.api, live.accountId, { amountCents: priceCents, reference: `booking:${bookingId}`, address }) : undefined;
    const key = `invoice:${bookingId}`;
    // Recheck mutable blockers when the invoice is reserved, including any desk note recorded during tax lookup.
    const reserved = await this.movements.insertStatement({ bookingId, kind: "invoice", amountCents: priceCents + (tax?.taxCents ?? 0), taxCents: tax?.taxCents ?? 0, taxSummary: tax?.summary ?? null, actorType: "operator", actorId: operatorId, reason: "Invoice instead of upfront payment", accountId: live.accountId, sourceRef: null, idempotencyKey: key }, nowIso(), {
      sql: `EXISTS (SELECT 1 FROM bookings b WHERE b.id=? AND b.current_occurrence_id=? AND b.state<>'cancelled' AND b.imported=0
        AND NOT EXISTS (SELECT 1 FROM booking_desk_money d WHERE d.booking_id=b.id AND d.taken_back_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM payment_redemptions r WHERE r.booking_id=b.id AND r.restored_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM booking_payments p WHERE p.booking_id=b.id)
        AND COALESCE((SELECT currency FROM payment_settings WHERE singleton_key='default'), 'usd')=?)`,
      params: [bookingId, booking.occurrence.id, quotedCurrency],
    }).run();
    return reserved.meta.changes ? this.movements.byKey(key) : undefined;
  }

  /** Stripe's signed `invoice.paid` settles the invoice once and queues its receipt; nothing else marks it paid. For
   * a cancelled booking (paid before the void reached Stripe) the payment is recorded and refunded in full, once (D4). */
  async receiveInvoiceEvent(event: { type: string; account?: string; data: { object: Record<string, unknown> } }, movement: Movement) {
    if (event.account !== movement.accountId) return { kind: "unauthorized" as const };
    if (event.type !== "invoice.paid") return { kind: "ignored" as const };
    const object = event.data.object;
    if (movement.status === "succeeded") return { kind: "processed" as const };
    // Without an invoice on record its answer was lost: the event names the movement itself.
    if ((movement.invoiceId && object.id !== movement.invoiceId) || object.status !== "paid" || object.amount_paid !== movement.amountCents || object.currency !== movement.currency) return { kind: "rejected" as const };
    const ref = typeof object.payment_intent === "string" ? object.payment_intent : object.id as string;
    if (typeof object.hosted_invoice_url === "string") await this.movements.attachInvoice(movement.id, { id: object.id as string, number: typeof object.number === "string" ? object.number : null, url: object.hosted_invoice_url });
    await this.service.settlePayment(movement, ref);
    return { kind: "processed" as const };
  }
}

/** An attempt that Stripe refused, or one of an older Dial under another key, is not taken up again. One without an
 * invoice may still be on its way to Stripe for a moment. */
function resumable(started: Movement) {
  return started.status === "pending" && started.idempotencyKey === `invoice:${started.bookingId}`
    && (Boolean(started.invoiceId) || Date.now() - Date.parse(started.updatedAt) >= staleAfterMs);
}

function view(movement: Movement): InvoiceView {
  return { id: movement.invoiceId!, number: movement.invoiceNumber, url: movement.invoiceUrl!, amountCents: movement.amountCents, currency: movement.currency, taxCents: movement.taxCents, taxSummary: movement.taxSummary, status: movement.status };
}

/** The invoice reaches the invitee with Stripe's hosted payment link. */
function invoiceMail(db: D1Database, booking: BookingRecord, invoice: Omit<InvoiceView, "status">, businessName: string) {
  const total = formatMoney(invoice.amountCents, invoice.currency);
  const tax = invoice.taxCents > 0 ? ` including ${formatMoney(invoice.taxCents, invoice.currency)} sales tax${invoice.taxSummary ? ` (${invoice.taxSummary})` : ""}` : "";
  const email = { messageKind: "invoice", to: booking.inviteeEmail, recipientRole: "invitee", subject: `Invoice from ${businessName}: ${total}`,
    text: [`Invoice ${invoice.number ?? invoice.id} from ${businessName}`, `${booking.eventTitle}: ${total}${tax}, due in ${dueInDays} days.`, `Pay securely on Stripe: ${invoice.url}`].join("\n") };
  const now = nowIso();
  return db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, booking_id, occurrence_id, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
    SELECT ?, 'mail_send', ?, ?, NULL, NULL, ?, 'pending', 0, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?) ON CONFLICT(idempotency_key) DO NOTHING`)
    .bind(createId(), `booking:${booking.id}:invoice:${invoice.id}:invitee`, booking.id, JSON.stringify(email), now, now, now, booking.id);
}

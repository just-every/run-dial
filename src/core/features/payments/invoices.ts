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
import type { Movement, MovementsRepository } from "./movements-repository";
import type { PaymentsRepository } from "./repository";
import { StripeApiError, type StripeApi } from "./stripe-api";
import { calculateTax, type BillingAddress } from "./tax";

const dueInDays = 7;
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
 * tax when Stripe Tax is on. Stripe hosts the invoice and its payment page; only Stripe's signed `invoice.paid`
 * marks it paid, and issuing again returns the same invoice. */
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
      return { invoiceOffer: null, ...(explain ? { invoiceNote: result.message } : {}) };
    }
    return { invoiceOffer: { priceCents: result.priceCents, currency: result.currency, taxRequired: (await this.money.settings()).taxEnabled } };
  }

  /** Leave an hour inside Stripe's 24-hour idempotency window for a retry to finish. Only the recorded
   * customer and draft can be retried. A missing identity or an older row needs review. */
  private async draft(movement: Movement) {
    if (movement.status !== "pending" || !movement.invoiceId || movement.invoiceNumber || movement.invoiceUrl
      || movement.idempotencyKey !== `invoice:${movement.bookingId}`) return;
    const age = Date.now() - Date.parse(movement.createdAt);
    if (!(age >= 0 && age < 23 * 3_600_000)) return;
    const customer = await this.db.prepare(`SELECT stripe_customer_id FROM payment_movements
      WHERE id=? AND invoice_id=? AND status='pending' AND invoice_url IS NULL`).bind(movement.id, movement.invoiceId).first<string>("stripe_customer_id");
    if (customer) return { customer, id: movement.invoiceId, movement };
  }

  /** The route loads the current operator record on every POST, even for a form left open before a desk payment. */
  async issue(booking: BookingRecord, operatorId: string, address?: BillingAddress, shownCurrency?: string) {
    const bookingId = booking.id;
    const existing = booking.money?.movements.find(movement => movement.kind === "invoice");
    if (existing?.invoiceId && existing.invoiceUrl && existing.status !== "failed") return { kind: "issued" as const, invoice: view(existing), reused: true };
    const draft = existing && await this.draft(existing);
    const result = await this.check(booking, draft?.movement.id);
    if (result.kind === "not_eligible") return result;
    const { priceCents, currency: quotedCurrency } = result;
    if (shownCurrency !== undefined && shownCurrency !== quotedCurrency) return unavailable("price_currency_changed", "The price is in another currency now. Reload this booking and check it before you send the invoice.");
    const settings = await this.money.settings({ bookingId });
    if (settings.taxEnabled && !address) return { kind: "address_required" as const };
    const live = await this.service.live();
    if ("refusal" in live) return { kind: "refused" as const, reason: live.refusal };
    if (draft && (draft.movement.accountId !== live.accountId || draft.movement.currency !== quotedCurrency
      || draft.movement.amountCents - draft.movement.taxCents !== priceCents)) {
      return unavailable("dial_invoice", "The original draft has different payment terms. Check it in Stripe with the owner.");
    }
    const movement = draft?.movement ?? await this.reserve(booking, operatorId, priceCents, quotedCurrency, live, settings.taxEnabled ? address : undefined);
    if (!movement) return unavailable("booking_changed", "The booking or its payments changed. Reload the booking and check for an existing invoice.");
    const { currency, taxCents, taxSummary } = movement;
    const businessName = settings.businessName ?? settings.hostName ?? branding.name;
    let customerCreated = Boolean(draft);
    try {
      const customer = draft ? { id: draft.customer } : await live.api.createCustomer(live.accountId, { email: booking.inviteeEmail, name: booking.inviteeName.slice(0, 200), "metadata[dial_booking_id]": bookingId,
        ...(address ? { "address[line1]": address.line1, ...(address.line2 ? { "address[line2]": address.line2 } : {}), "address[city]": address.city, "address[state]": address.state, "address[postal_code]": address.postalCode, "address[country]": address.country } : {}) }, `dial-invoice-${movement.id}-customer`);
      customerCreated = true;
      if (!draft) await this.movements.attachCustomer(movement.id, customer.id);
      const invoiceDraft = draft ?? await live.api.createInvoice(live.accountId, { customer: customer.id, currency, collection_method: "send_invoice", days_until_due: String(dueInDays), auto_advance: "false", description: `${booking.eventTitle} with ${businessName}`.slice(0, 500),
        "metadata[dial_movement_id]": movement.id, "metadata[dial_booking_id]": bookingId }, `dial-invoice-${movement.id}-invoice`);
      if (!draft) await this.movements.attachInvoiceDraft(movement.id, invoiceDraft.id);
      await live.api.createInvoiceItem(live.accountId, { customer: customer.id, invoice: invoiceDraft.id, amount: String(movement.amountCents - taxCents), currency, description: `${booking.eventTitle} (${booking.durationMinutes} minutes)`.slice(0, 500) }, `dial-invoice-${movement.id}-item-0`);
      if (taxCents > 0) await live.api.createInvoiceItem(live.accountId, { customer: customer.id, invoice: invoiceDraft.id, amount: String(taxCents), currency, description: `Sales tax${taxSummary ? ` (${taxSummary})` : ""}`.slice(0, 500) }, `dial-invoice-${movement.id}-item-1`);
      const invoice = await live.api.finalizeInvoice(live.accountId, invoiceDraft.id, `dial-invoice-${movement.id}-finalize`);
      if (invoice.id !== invoiceDraft.id || invoice.total !== movement.amountCents || invoice.currency !== currency || !invoice.hosted_invoice_url) { await this.movements.fail(movement.id, "invoice_amount_mismatch"); return { kind: "failed" as const, reason: "invoice_amount_mismatch" }; }
      await this.movements.attachInvoice(movement.id, { id: invoice.id, number: invoice.number, url: invoice.hosted_invoice_url });
      await this.db.batch([invoiceMail(this.db, booking, { id: invoice.id, number: invoice.number, url: invoice.hosted_invoice_url, amountCents: movement.amountCents, currency, taxCents, taxSummary }, businessName)]);
      return { kind: "issued" as const, invoice: view((await this.movements.get(movement.id))!), reused: false };
    } catch (error) {
      // A definite refusal is recorded; a lost response stays pending for review against the original invoice.
      if (error instanceof StripeApiError && error.status >= 400 && error.status < 500 && error.status !== 409 && error.status !== 429) {
        if (!customerCreated) await this.movements.customerRefused(movement.id);
        await this.movements.fail(movement.id, error.code);
      }
      return { kind: "failed" as const, reason: error instanceof StripeApiError ? error.code : "stripe_unavailable" };
    }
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
    if (object.id !== movement.invoiceId || object.status !== "paid" || object.amount_paid !== movement.amountCents || object.currency !== movement.currency) return { kind: "rejected" as const };
    const ref = typeof object.payment_intent === "string" ? object.payment_intent : object.id as string;
    await this.service.settlePayment(movement, ref);
    return { kind: "processed" as const };
  }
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

import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { hostDateFilterBounds } from "../core/features/bookings/operator-date-filters";
import { phonesOf } from "../core/features/bookings/desk-client";
import type { BookingRecord } from "../core/features/bookings/types";
import { foldEmail } from "../core/features/erasure";
import type { VisitBilling, VisitInvoice } from "../core/features/payments/visit-billing";
import { visitReference, type DeskMoney } from "../core/shared/desk-money";
import { noAddress } from "../core/shared/no-address";
import { hostDateSchema } from "../core/shared/scheduling";
import { bookingReadClass, stateDigest } from "./booking-native-state";
import { nativeTool, objectOutput } from "./native-tool";
import { refusal } from "./refusals";
import { deskEntry } from "./resource-bookings";
import { resourceText } from "./resource-definition";
import { visitBalance } from "./visit-balance";

const cents = (amount: string) => Math.round(Number(amount) * 100);
const input = z.object({
  fromDate: hostDateSchema.describe("The first day of visits, in the host profile's zone."),
  throughDate: hostDateSchema.describe("The last day of visits, the same day for one evening."),
  prices: z.array(z.object({
    eventTypeId: z.string().length(26),
    durationMinutes: z.number().int().min(5).max(480).optional().describe("Only when the price depends on the length."),
    amount: z.string().regex(/^\d{1,7}(\.\d{1,2})?$/u).describe("What one visit costs, such as \"80.00\", without a currency sign. \"0\" for a free one."),
  }).strict()).min(1).max(100).describe("The company's own prices. Dial does not know them. Ask if you were not told, and never read one from a guess."),
  currency: z.string().regex(/^[A-Z]{3}$/u).describe("Such as EUR."),
  taxable: z.boolean().describe("Whether sales tax applies to these visits: the company's own fact."),
  dueInDays: z.number().int().min(0).max(365).describe("Days from the visit until the bill is due."),
  limit: z.number().int().min(1).max(500).default(100),
  offset: z.number().int().min(0).default(0),
}).strict().refine(value => value.fromDate <= value.throughDate, { path: ["throughDate"], message: "The end must follow the start." });

type Price = z.output<typeof input>["prices"][number];
const day = (instant: string, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
const words = (date: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(date));
const later = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
/** One lasting ID for a client, in the characters billing systems take. Two addresses never share one: a bill would reach the wrong client. */
const clientId = async (email: string) => {
  const id = foldEmail(email).replace(/[^A-Za-z0-9.@-]/gu, sign => `:${sign.codePointAt(0)!.toString(16)}:`).replace("@", "_");
  return id.length > 80 ? `${id.slice(0, 40)}:${(await stateDigest(id)).slice(-32)}` : id;
};

/** An exact length wins over the price for the event type. */
const priceOf = (prices: Price[], { eventTypeId, durationMinutes }: BookingRecord) => {
  const own = prices.filter(price => price.eventTypeId === eventTypeId);
  return own.find(price => price.durationMinutes === durationMinutes) ?? own.find(price => price.durationMinutes === undefined);
};

/** Why a visit gets no bill here, or null when it took place and nothing has paid for it. */
function unbilled(booking: BookingRecord, now: number, billing: VisitBilling) {
  if (booking.state === "cancelled") return "cancelled";
  if (Date.parse(booking.occurrence.endAt) > now) return "not_yet";
  if (!booking.attendance) return "not_marked";
  if (booking.attendance.status === "no_show") return "no_show";
  if (billing.reason === "dial_invoice") return "dial_invoice";
  if (billing.reason === "paid_upfront") return "dial_payment";
  if (billing.reason === "credit_used") return "credit_used";
  return booking.eventTypeId || billing.earlier ? null : "no_event_type";
}

/** Keep outside payments visible without treating them as settlement of Dial's invoice or deposit balance. */
const unweighed = new Set(["cancelled", "not_yet", "not_marked", "no_show", "dial_invoice", "dial_payment", "credit_used"]);

/** Which money keeps a visit out of the bills. A bill for the whole price would ask for it again. The reason never says
 * that a visit is settled: `visitBalance` does. */
function paidReason(earlier: string | undefined, desk: DeskMoney[], currency: string, price: number | undefined) {
  const [, amount, unit] = /^(\d+(?:\.\d+)?) ([A-Z]{3}) /u.exec(earlier ?? "") ?? [], before = unit === currency ? cents(amount) : 0;
  // Without a price, or in words or a currency that cannot be weighed against it, the owner judges.
  if (earlier !== undefined && (price === undefined || unit !== currency || before >= price)) return "paid_before_move";
  if (price === undefined) return "no_price";
  if (!price) return "free";
  if (desk.length) return desk.every(entry => entry.currency === currency) && desk.reduce((sum, entry) => sum + entry.amountCents, before) >= price ? "desk_payment" : "part_paid_at_desk";
  return earlier === undefined ? null : "part_paid_before_move";
}

/** The price the caller names is before tax. It cannot replace the amount on the existing invoice. */
function invoiceForPrice(invoice: VisitInvoice, currency: string, price?: Price) {
  if (invoice.currency !== currency) return { ...invoice, next: `${invoice.next} The invoice is in ${invoice.currency}. Do not compare it with a price in ${currency}.` };
  if (price && cents(price.amount) !== cents(invoice.amount) - cents(invoice.tax)) {
    return { ...invoice, next: `${invoice.next} The price you gave differs from the invoice before tax. Ask the owner to check the agreed price.` };
  }
  return invoice;
}

export function visitBillTool(services: AppServices): ToolDefinition {
  return nativeTool({
    name: "dial.bookings.to_bill", title: "Read visits ready to bill", scope: "dial:read", readOnly: true,
    description: "Read visits marked attended between two days. Mark who came with dial.bookings.attendance first. Hold back every bill named in movedIn, including byHand, until the owner checks the old booking service. A missing payment record proves nothing. Look up the booking's stable reference first in the billing system, even after a move. Only for a new bill, pass the entry of bills unchanged to nectar.bills.propose with an idempotency_key. Dial cannot see bills sent elsewhere. A client without email has no billing_email. Have the desk hand over their bill using byHand. Never invent an address. others gives a reason for every withheld visit. dial_invoice means Dial already has an invoice record. Read invoice.state and invoice.next, use its reference to check for earlier bills, and never propose another. Issued does not mean paid. A refund, failed attempt or void does not establish a debt. dial_payment includes deposits. Check dial.payments.booking_money for the original payment and balance. credit_used means a credit was applied. For desk_payment, part_paid_at_desk, paid_before_move, part_paid_before_move and no_event_type, read balance. An earlier payment proves only what the old service recorded. received lists the money, state is settled, part_paid or unknown, remaining is the amount open on your price or null when unknown. Resolve needsPerson before charging. Only settled with an empty needsPerson is finished. Use balance.reference for any bill the owner agrees to write by hand. Never convert a currency or guess a price, tax or amount. no_price needs a price, not_marked needs attendance, and the owner decides about no_show or cancelled. Covers all hosts. Dial bills nobody, sends nothing and keeps no price.",
    input, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "BOOK-011"], untrusted: true,
    classify: args => bookingReadClass(args.limit),
    async run({ fromDate, throughDate, prices, currency, taxable, dueInDays, limit, offset }, ctx) {
      const profile = await services.hostProfile.getProfile();
      if (!profile) throw refusal("host_profile_required");
      const { bookings, totalCount } = await services.bookings.listForOperatorWithCount({ nativeHostOnly: true, limit, offset,
        ...hostDateFilterBounds(fromDate, throughDate, profile.timezone) });
      const visits = await services.payments.invoices.forVisits(bookings);
      const today = day(new Date(ctx.now()).toISOString(), profile.timezone);
      const read = await Promise.all(bookings.map(async booking => {
        const price = priceOf(prices, booking), billing = visits.get(booking.id)!;
        const { desk: paid, earlier, invoice } = billing;
        const reason = unbilled(booking, ctx.now(), billing) ?? paidReason(earlier && String(earlier.value), paid, currency, price && cents(price.amount));
        const date = day(booking.occurrence.startAt, booking.hostTimezone), host = booking.person?.name ?? profile.name;
        const what = resourceText(booking.eventTitle), name = resourceText(booking.inviteeName), id = visitReference(booking.id);
        const unreachable = noAddress(booking.inviteeEmail), imported = Boolean(booking.imported);
        const handOver = async (client: string) => ({ reference: id, client: booking.inviteeEmail, name, phone: (await phonesOf(ctx.db, [client])).values().next().value ?? null });
        const balance = reason && !unweighed.has(reason) && (earlier || paid.length || reason === "no_event_type")
          ? visitBalance({ reference: id, imported, earlier: earlier && String(earlier.value), desk: paid, price: price && cents(price.amount), currency, taxable, unreachable }) : undefined;
        const client = async () => (await services.clients.records.profile(booking.inviteeEmail))?.email ?? booking.inviteeEmail;
        if (reason) return { other: { bookingId: booking.id, eventTypeId: booking.eventTypeId, visit: what, with: host, date, client: name, reason,
          ...(invoice ? { invoice: invoiceForPrice(invoice, currency, price) } : {}),
          ...(reason === "dial_payment" ? { next: billing.next } : {}),
          ...(booking.cancelledAt ? { cancelledAt: booking.cancelledAt, startAt: booking.occurrence.startAt } : {}),
          ...(earlier ? { paidBeforeMove: resourceText(String(earlier.value)) } : {}), ...(paid.length ? { deskMoney: paid.map(deskEntry) } : {}),
          ...(balance ? { balance } : {}), ...(unreachable && balance && balance.state !== "settled" ? { byHand: await handOver(await client()) } : {}) } };
        const amount = (cents(price!.amount) / 100).toFixed(2), due = later(date, dueInDays), known = await client();
        return { byHand: unreachable ? await handOver(known) : undefined, movedIn: imported ? { reference: id, name } : undefined, bill: {
          reference: id, source: { agreement: id, revision: 1, title: `${what}, ${name}, ${words(date)}`.slice(0, 200) },
          customer: { external_id: await clientId(known), name, ...(unreachable ? {} : { billing_email: booking.inviteeEmail }) }, currency,
          lines: [{ description: `${what}, ${booking.durationMinutes} minutes, with ${host}, ${words(date)}`.slice(0, 200), amount, taxable }],
          total: amount, due_date: due < today ? today : due,
        } };
      }));
      const more = offset + bookings.length < totalCount;
      return { result: { bills: read.flatMap(row => row.bill ? [row.bill] : []), others: read.flatMap(row => row.other ? [row.other] : []),
        ...(read.some(row => row.byHand) ? { byHand: { bills: read.flatMap(row => row.byHand ? [row.byHand] : []),
          next: "These clients have no email address, so their bills carry no billing_email and no system can mail them. Never fill in an address. Have the desk print the bill or hand it over, or ask how they want it at this telephone number." } } : {}),
        ...(read.some(row => row.movedIn) ? { movedIn: { bills: read.flatMap(row => row.movedIn ? [row.movedIn] : []),
          next: "These visits came from an old booking service and its saved records state no payment. That does not prove that nothing was paid there. Ask the owner to look there before you pass these bills on or have the desk hand one over." } } : {}),
        hostTimezone: profile.timezone, totalCount, limit, offset, more,
        ...(taxable ? { tax: "The totals state no tax. Before you send a bill, add the tax the company told you, or say that it comes on top." } : {}) } };
    },
  });
}

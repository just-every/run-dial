import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { hostDateFilterBounds } from "../core/features/bookings/operator-date-filters";
import { phonesOf } from "../core/features/bookings/desk-client";
import type { BookingRecord } from "../core/features/bookings/types";
import { foldEmail } from "../core/features/erasure";
import type { DeskMoney } from "../core/shared/desk-money";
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

/** What a move wrote down when the client had already paid the old booking service. */
const paidBefore = ({ imported, answers }: BookingRecord) => imported ? answers.find(answer => answer.key === "imported_payment") : undefined;

/** Why a visit gets no bill here, or null when it took place and nothing has paid for it. */
function unbilled(booking: BookingRecord, now: number, credited: Set<string>) {
  if (booking.state === "cancelled") return "cancelled";
  if (Date.parse(booking.occurrence.endAt) > now) return "not_yet";
  if (!booking.attendance) return "not_marked";
  if (booking.attendance.status === "no_show") return "no_show";
  if (booking.payment) return "dial_payment";
  if (credited.has(booking.id)) return "credit_used";
  return booking.eventTypeId || paidBefore(booking) ? null : "no_event_type";
}

/** These did not take place, or Dial itself holds what was paid. Money from elsewhere is then quoted and not weighed. */
const unweighed = new Set(["cancelled", "not_yet", "not_marked", "no_show", "dial_payment", "credit_used"]);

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

export function visitBillTool(services: AppServices): ToolDefinition {
  return nativeTool({
    name: "dial.bookings.to_bill", title: "Read visits ready to bill", scope: "dial:read", readOnly: true,
    description: "Turn the visits marked attended between two days into bills, one for each, ready for another system. Mark who came with dial.bookings.attendance first. Each entry of bills has exactly the fields nectar.bills.propose takes: pass it on unchanged and add only an idempotency_key. Its reference comes from the booking and stays the same after a move or a repeat, so a visit is billed once however often you ask. others lists every other visit of those days with the reason it has no bill: not_marked still needs its outcome, no_price needs a price from you, dial_payment already has money in Dial, credit_used was paid with a package, membership, gift certificate or coupon, paid_before_move and part_paid_before_move had money taken by the old booking service, which paidBeforeMove quotes, desk_payment and part_paid_at_desk had money written down at the desk, no_event_type moved in without one so no price here fits it and you write that bill yourself, no_show and cancelled are yours to judge by the company's own rule. An earlier payment proves only what the old service had recorded when its records were saved, not that it was the whole price or was kept. So no reason says that a visit is settled, not even paid_before_move: read balance, which stands on every attended visit with money from the old service or the desk and on no_event_type. Its received lists what came in, state is settled, part_paid or unknown, remaining is what is open on the price you gave, or null when that cannot be known, and needsPerson lists what a person must settle before anything is charged. Only settled with an empty needsPerson is finished. Give a bill you write yourself the balance's own reference, so that a repeat names the same bill. Never convert a currency or guess a price, a tax or a missing amount. movedIn names bills for visits from an old service whose records state no payment: that proves nothing, so ask the owner to look there before you pass those on. A client without an email address gets a bill without billing_email, and byHand names those that somebody must hand over, also beside a balance that is not settled. An invoice that Dial itself issued is not seen here, not even a paid one: where the company uses those, read dial.payments.booking_money before you pass a bill on. Covers everyone who takes bookings here. Dial bills nobody, sends nothing and keeps no price.",
    input, outputSchema: objectOutput, classes: ["sensitive"], clauses: ["BOOK-004", "BOOK-011"], untrusted: true,
    classify: args => bookingReadClass(args.limit),
    async run({ fromDate, throughDate, prices, currency, taxable, dueInDays, limit, offset }, ctx) {
      const profile = await services.hostProfile.getProfile();
      if (!profile) throw refusal("host_profile_required");
      const { bookings, totalCount } = await services.bookings.listForOperatorWithCount({ nativeHostOnly: true, limit, offset,
        ...hostDateFilterBounds(fromDate, throughDate, profile.timezone) });
      const credited = await services.payments.entitlements.redeemed(bookings.map(booking => booking.id));
      const today = day(new Date(ctx.now()).toISOString(), profile.timezone);
      const read = await Promise.all(bookings.map(async booking => {
        const price = priceOf(prices, booking), paid = booking.deskMoney?.filter(entry => !entry.takenBackAt) ?? [];
        const earlier = paidBefore(booking);
        const reason = unbilled(booking, ctx.now(), credited) ?? paidReason(earlier && String(earlier.value), paid, currency, price && cents(price.amount));
        const date = day(booking.occurrence.startAt, booking.hostTimezone), host = booking.person?.name ?? profile.name;
        const what = resourceText(booking.eventTitle), name = resourceText(booking.inviteeName), id = `dial-visit-${booking.id}`;
        const unreachable = noAddress(booking.inviteeEmail), imported = Boolean(booking.imported);
        const handOver = async (client: string) => ({ reference: id, client: booking.inviteeEmail, name, phone: (await phonesOf(ctx.db, [client])).values().next().value ?? null });
        const balance = reason && !unweighed.has(reason) && (earlier || paid.length || reason === "no_event_type")
          ? visitBalance({ reference: id, imported, earlier: earlier && String(earlier.value), desk: paid, price: price && cents(price.amount), currency, taxable, unreachable }) : undefined;
        const client = async () => (await services.clients.records.profile(booking.inviteeEmail))?.email ?? booking.inviteeEmail;
        if (reason) return { other: { bookingId: booking.id, eventTypeId: booking.eventTypeId, visit: what, with: host, date, client: name, reason,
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

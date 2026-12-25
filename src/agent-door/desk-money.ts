import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { nativeBooking } from "../core/features/bookings/delegation";
import { deskMoneyBetween, deskMoneyEntry, recordDeskMoney, takeBackDeskMoney } from "../core/features/bookings/desk-money";
import type { BookingMoney } from "../core/features/payments";
import { unanswered } from "../core/features/payments/movements-repository";
import { currencyCode } from "../core/shared/currency";
import { deskAmount, deskMethods, deskWords } from "../core/shared/desk-money";
import { hostDateSchema } from "../core/shared/scheduling";
import { bookingReadClass, bookingTarget } from "./booking-native-state";
import { bookingId } from "./booking-schemas";
import { nativeTool, objectOutput, required, standard, type ToolContext } from "./native-tool";
import { refusal } from "./refusals";
import { deskEntry } from "./resource-bookings";
import { resourceText } from "./resource-definition";

const record = bookingId.extend({
  amount: z.string().regex(/^(?=.*[1-9])\d{1,7}(\.\d{1,2})?$/u).describe("What was paid, such as \"18.00\", without a currency sign. The visit's own money only: leave out a tip or goods."),
  currency: z.string().regex(/^[A-Z]{3}$/u).describe("Such as USD."),
  paidOn: hostDateSchema.describe("The day the money was paid, in the visit's host time zone. Today or earlier."),
  method: z.enum(deskMethods).describe("card_reader is the shop's own reader or till. A card paid through Dial is never written down here: Dial records it itself."),
  another: z.boolean().optional().describe("true only when the client really paid the same amount twice on one day in the same way. Without it a second identical record is refused."),
});
const writer = (ctx: ToolContext) => `agent:${ctx.operationId}`;
const inCents = (amount: string) => Math.round(Number(amount) * 100);
/** What the client can still pay through Dial for a visit that the desk has just taken money for. */
const stillOpen = (money: BookingMoney | undefined) => {
  if (!money) return [];
  const shown = (amountCents: number) => deskAmount({ amountCents, currency: currencyCode(money.ledger.currency) }), balance = money.ledger.balanceDueCents;
  const invoice = money.movements.find(movement => movement.kind === "invoice" && movement.status === "pending" || unanswered(movement));
  return [
    ...(balance > 0 ? [`Dial still counts ${shown(balance)} as open on this visit and goes on asking the client for it.`] : []),
    ...(invoice ? [unanswered(invoice) ? `Dial started an invoice of ${shown(invoice.amountCents)} for this visit and does not know whether Stripe holds it.`
      : `Dial's own invoice for this visit, ${shown(invoice.amountCents)}, can still be paid, so the client could pay twice.`] : []),
  ];
};
const noMoney = "This is a note beside the visit. No money moves, no card is charged and nobody is written to.";

export function deskMoneyTools(services: AppServices): ToolDefinition[] {
  const visit = async (id: string, ctx: ToolContext) => {
    required(await nativeBooking(ctx.db, id));
    return required(await services.bookings.getForOperator(id));
  };
  const entryOf = async (id: string, ctx: ToolContext) => required(await deskMoneyEntry(ctx.db, id));
  return [
    nativeTool({
      name: "dial.desk_money.record", title: "Write down money taken at the desk", scope: "dial:desk-money", readOnly: false,
      description: "Write down that a client paid for one visit outside Dial: cash, the shop's own card reader or a bank transfer. One call for each payment, only from what the desk or the owner told you. It is a note and not proof: Dial moves no money, emails nobody, and never counts it as a card payment or as revenue in its reports. dial.bookings.read then shows it, and dial.bookings.to_bill makes no bill for a visit paid in full this way. Wrong entry: dial.desk_money.take_back, then write it again.",
      input: record, outputSchema: objectOutput, classes: ["standard", "sensitive"], clauses: ["PAY-008", "AGENT-001"],
      target: args => ({ kind: "booking", id: String(args.id) }),
      authorize: async (args, ctx) => { required(await nativeBooking(ctx.db, args.id)); },
      classify: () => [...standard(), ...bookingReadClass()],
      summary: async (args, ctx) => {
        const booking = await visit(args.id, ctx);
        return { target: bookingTarget(booking, booking.eventTitle),
          items: [`Write down ${deskWords({ ...args, amountCents: inCents(args.amount) })}`, booking.occurrence.startAt, noMoney] };
      },
      async run({ id, amount, another, ...paid }, ctx) {
        const booking = await visit(id, ctx), now = new Date(ctx.now());
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: booking.hostTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
        if (paid.paidOn > today) throw refusal("desk_money_in_future");
        const written = await recordDeskMoney(ctx.db, id, { ...paid, amountCents: inCents(amount), operatorId: ctx.person.id, recordedBy: writer(ctx) }, another === true, now.toISOString());
        if (!written) {
          required(await nativeBooking(ctx.db, id));
          throw new ToolRefusal("desk_money_recorded", "The same payment already stands on this visit: same amount, day and way of paying. Nothing was written.", {
            next: "Read deskMoney with dial.bookings.read. If the client really paid the same amount again that day, repeat with another true.",
          });
        }
        const open = stillOpen(booking.money);
        return { result: { bookingId: id, deskMoney: deskEntry(await entryOf(written, ctx)), moved: "none",
          ...(open.length ? { next: `${open.join(" ")} A note here does not settle that. Tell the owner, who can decide in Dial.` } : {}) } };
      },
    }),
    nativeTool({
      name: "dial.desk_money.take_back", title: "Take back a desk payment written down wrongly", scope: "dial:desk-money", readOnly: false,
      description: "Take back one record of dial.desk_money.record, by its id. It stays readable with the time it was taken back and no longer counts in any total. This refunds nobody: for money that was given back to a client, ask the owner how they keep it. Taking back twice changes nothing.",
      input: z.object({ id: z.string().length(26).describe("The id of the record in deskMoney, not the booking's.") }).strict(),
      outputSchema: objectOutput, classes: ["standard", "sensitive"], clauses: ["PAY-008", "AGENT-001"],
      authorize: async (args, ctx) => { await entryOf(args.id, ctx); },
      classify: () => [...standard(), ...bookingReadClass()],
      summary: async (args, ctx) => {
        const entry = await entryOf(args.id, ctx), booking = await visit(entry.bookingId, ctx);
        return { target: bookingTarget(booking, booking.eventTitle), items: [`Take back ${deskWords(entry)}`, booking.occurrence.startAt, "No money is given back and nobody is written to."] };
      },
      async run({ id }, ctx) {
        await takeBackDeskMoney(ctx.db, id, writer(ctx), new Date(ctx.now()).toISOString());
        const entry = await entryOf(id, ctx);
        return { result: { bookingId: entry.bookingId, deskMoney: deskEntry(entry), moved: "none" } };
      },
    }),
    nativeTool({
      name: "dial.desk_money.list", title: "List money taken at the desk", scope: "dial:read", readOnly: true,
      description: "Read what was written down as paid at the desk between two days, by the day it was paid and whenever the visit is, with totals for each currency and way of paying. Compare them with the drawer, the reader and the bank: Dial cannot see those. Totals cover all pages and leave out records taken back, which stay in the list. Covers everyone who takes bookings here, and person says whose visit each payment was for. Card payments through Dial are not in it: read dial.accounting.reconciliation for those.",
      input: z.object({ fromDate: hostDateSchema, throughDate: hostDateSchema, limit: z.number().int().min(1).max(500).default(100), offset: z.number().int().min(0).default(0) }).strict()
        .refine(value => value.fromDate <= value.throughDate, { path: ["throughDate"], message: "The end must follow the start." }),
      outputSchema: objectOutput, classes: ["sensitive"], clauses: ["PAY-008"], untrusted: true,
      classify: args => bookingReadClass(args.limit),
      async run({ fromDate, throughDate, limit, offset }, ctx) {
        const page = await deskMoneyBetween(ctx.db, fromDate, throughDate, limit, offset);
        return { result: { totals: page.totals.map(({ amountCents, ...total }) => ({ ...total, amount: (amountCents / 100).toFixed(2) })),
          deskMoney: page.entries.map(entry => ({ ...deskEntry(entry), bookingId: entry.bookingId, ...(entry.person ? { person: entry.person } : {}), visit: resourceText(entry.visit), client: resourceText(entry.client), startAt: entry.startAt, state: entry.state })),
          totalCount: page.totalCount, limit, offset, more: offset + page.entries.length < page.totalCount } };
      },
    }),
  ];
}

import { eventChangeClasses } from "./event-tool-support";
import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { groupConfigurationMessages } from "../core/features/group-events/configuration";
import type { CurrencyPreview } from "../core/features/payments/currency-change";
import { eventPriceInputSchema } from "../core/features/payments/pricing";
import { paymentTermsInputSchema, termsRefusalMessage } from "../core/features/payments/terms";
import { nativeTool, required, standard, live, objectOutput } from "./native-tool";
import { amountWords, approvalAmount, limitWords } from "./payment-facts";
import { paymentMoneyTools } from "./payment-money-tools";
import { accountingTools } from "./accounting-tools";
import { entitlementTools } from "./entitlement-tools";
import { noticeTools } from "./notice-tools";

const eventInput = z.object({ id: z.string().min(1).max(64) }).strict();

/** What a currency change touches, without client names: the bookings are named by their ids. */
const currencyChange = ({ from, to, reprices, keeps, blocks, notes }: CurrencyPreview) => ({ from, to, blocks, notes,
  takesNewCurrency: reprices, keepsOwnCurrency: keeps.map(({ kind, bookingId, startAt, amountCents, currency }) => ({ kind, bookingId, startAt, amountCents, currency })) });

/** Native PAY commands, plus their accounting, appointment-credit and notice boundaries. */
export function paymentTools(services: AppServices): ToolDefinition[] {
  const event = async (id: string) => required(await services.eventTypes.getEventType(id));
  const eventSummary = async (id: string) => {
    const saved = await event(id);
    return { target: { id: saved.id, name: saved.title } };
  };
  return [
    nativeTool({
      name: "dial.payments.price_get", title: "Read event price", description: "Read an event's price and its duration-specific prices. Amounts are hundredths of the currency named beside them.",
      scope: "dial:read", readOnly: true, input: eventInput, outputSchema: objectOutput, classes: ["standard"], clauses: ["PAY-001"],
      classify: async args => { await event(args.id); return standard(); },
      run: async args => { await event(args.id); return { result: await services.payments.eventPrice(args.id) }; },
    }),
    nativeTool({
      name: "dial.payments.price_set", title: "Set event price", description: "Set the price of the native event durations, preserving deposit compatibility. Does not charge anyone. Amounts are hundredths of the one currency this installation takes, which dial.payments.settings_get names: 6000 is 60.00. Say that currency in price.currency when somebody told you the price, so that a price meant in other money is refused instead of saved.",
      scope: "dial:write", readOnly: false, input: eventInput.extend({ price: eventPriceInputSchema }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["PAY-001", "PAY-003"], classify: async args => eventChangeClasses([await event(args.id)]),
      revisionType: "string", revision: async args => JSON.stringify([(await event(args.id)).updatedAt, await services.payments.eventPrice(args.id), (await services.payments.eventTerms(args.id)).version]),
      summary: async args => {
        const currency = await services.payments.currency.current();
        return { ...await eventSummary(args.id), ...(args.price.amountCents !== null ? { amount: approvalAmount(args.price.amountCents, currency) } : {}), items: args.price.durationPrices.map(price => `${price.durationMinutes} minutes: ${amountWords(price.amountCents, currency)}`) };
      },
      run: async args => {
        const priced = await event(args.id);
        if (priced.groupCapacity != null && (args.price.amountCents !== null || args.price.durationPrices.length > 0)) throw new ToolRefusal("group_payment_unsupported", groupConfigurationMessages.group_payment_unsupported, {
          next: "Leave the group event without a price and say in its description how to pay, or offer it as one-to-one bookings.",
        });
        const result = await services.payments.savePrice(priced, args.price);
        if (result.kind === "deposit_conflict") throw new ToolRefusal("deposit_conflict", "The proposed price conflicts with the event deposit.", {
          next: "Check dial.payments.terms_get and ensure every duration supports the deposit and remaining balance.",
        });
        if (result.kind === "refused_amount") throw new ToolRefusal(result.code, result.message, {
          next: "Read the currency with dial.payments.settings_get and ask the owner for the price in it. Never convert a price yourself.",
        });
        if (result.kind !== "saved") throw new ToolRefusal("invalid_price", "The prices do not match the event's offered durations.", {
          next: "Check dial.event.get and supply a base price or a unique price for each offered duration.",
        });
        return { result: result.price };
      },
    }),
    nativeTool({
      name: "dial.payments.terms_get", title: "Read event payment terms", description: "Read the saved deposit, balance due time, cancellation window and consented fee settings.",
      scope: "dial:read", readOnly: true, input: eventInput, outputSchema: objectOutput, classes: ["standard"], clauses: ["PAY-003"],
      classify: async args => { await event(args.id); return standard(); },
      run: async args => { await event(args.id); return { result: await services.payments.eventTerms(args.id) }; },
    }),
    nativeTool({
      name: "dial.payments.terms_set", title: "Set event payment terms", description: "Save native deposit, balance and cancellation terms. Existing bookings retain the terms they accepted. Amounts are hundredths of the installation's currency, which dial.payments.settings_get names.",
      scope: "dial:write", readOnly: false, input: eventInput.extend({ terms: paymentTermsInputSchema }).strict(), outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["PAY-003"], classify: async args => eventChangeClasses([await event(args.id)]),
      revisionType: "integer", revision: async args => { await event(args.id); return (await services.payments.eventTerms(args.id)).version; },
      summary: async args => { const currency = await services.payments.currency.current(); return { ...await eventSummary(args.id), items: [
        args.terms.deposit.kind === "fixed" ? `Deposit: ${amountWords(args.terms.deposit.amountCents, currency)}` : args.terms.deposit.kind === "percent" ? `Deposit: ${args.terms.deposit.percent}%` : "No deposit",
        `Balance due ${args.terms.balanceDueHours} hours before the booking`,
        `Free cancellation window: ${args.terms.freeWindowHours === null ? "none" : `${args.terms.freeWindowHours} hours`}`,
        `Late cancellation fee: ${amountWords(args.terms.lateCancelFeeCents, currency)}`, `No-show fee: ${amountWords(args.terms.noShowFeeCents, currency)}`,
      ] }; },
      run: async args => {
        const result = await services.payments.saveTerms(await event(args.id), args.terms);
        if (result.kind !== "saved") throw new ToolRefusal(result.refusal, "The proposed payment terms conflict with the event settings.", {
          next: termsRefusalMessage(result.refusal, result.currency),
        });
        return { result: result.terms };
      },
    }),
    nativeTool({
      name: "dial.payments.settings_get", title: "Read payment settings", description: "Read the one currency this installation takes payment in, whether Stripe is connected and in live or test mode, Stripe Tax and the business name used on invoices and receipts. While stripe.state is not connected, nobody can book a priced event or buy a package. Only the owner can connect it or change the currency, in Settings. Pass previewCurrency, such as EUR, to see what a change would touch before you ask the owner for it: this changes nothing.",
      scope: "dial:read", readOnly: true, input: z.object({ previewCurrency: z.string().max(8).optional().describe("A three-letter code, such as EUR.") }).strict(), outputSchema: objectOutput, classes: ["standard"], clauses: ["PAY-001", "PAY-005"],
      classify: () => standard(), run: async ({ previewCurrency }) => {
        const [{ state, livemode }, settings, outcome] = await Promise.all([services.payments.connection.status(), services.payments.settings(), previewCurrency === undefined ? undefined : services.payments.currency.preview(previewCurrency)]);
        if (outcome?.kind === "refused") throw new ToolRefusal("currency_unsupported", outcome.message, { next: "Tell the owner. They can take payment for these appointments outside Dial, or choose a currency Dial offers." });
        return { result: { ...settings, policyLimits: limitWords(settings.currency), stripe: { state, mode: state === "connected" ? livemode ? "live" : "test" : null },
          ...(outcome ? { currencyChange: { ...currencyChange(outcome.preview), next: outcome.preview.blocks.length ? "Settle what blocks lists first." : "Show the owner this list. They make the change themselves in Dial, under Settings, Stripe payments, Currency." } } : {}) } };
      },
    }),
    nativeTool({
      name: "dial.payments.settings_set", title: "Set tax and business settings", description: "Set Stripe Tax and the business name used on future native invoices and receipts. Stripe Tax here is United States sales tax and needs payments in US dollars. The currency is the owner's to change, in Settings.",
      scope: "dial:write", readOnly: false, input: z.object({ taxEnabled: z.boolean(), businessName: z.string().trim().max(120).nullable() }).strict(), outputSchema: objectOutput,
      classes: ["live"], clauses: ["PAY-005"], classify: () => [live("booking-payments")],
      summary: args => ({ target: { id: "payment-settings", name: "Payment settings" }, items: [args.taxEnabled ? "Enable Stripe Tax" : "Disable Stripe Tax", args.businessName ? `Business: ${args.businessName}` : "Use the host's name"] }),
      run: async args => {
        if (args.taxEnabled && await services.payments.currency.current() !== "usd") throw new ToolRefusal("tax_usd_only", "Dial calculates United States sales tax only, and this installation does not take payment in US dollars.", {
          next: "Leave taxEnabled false. The price is what the client pays, so any VAT or GST belongs in it.",
        });
        await services.payments.saveSettings({ taxEnabled: args.taxEnabled, businessName: args.businessName || null });
        return { result: await services.payments.settings() };
      },
    }),
    ...paymentMoneyTools(services), ...accountingTools(services), ...entitlementTools(services), ...noticeTools(services),
  ];
}

import { z } from "zod";
import { currencyCode, minimumCents, minimumText, type Currency } from "../../shared/currency";
import type { EventPrice } from "../../shared/event-price";
export { isPaid, priceForDuration, type EventPrice } from "../../shared/event-price";

export type PriceRow = { durationMinutes: number; amountCents: number };

const cents = z.number().int().min(50).max(99_999_999);
/** The currency the sender believes the amounts are in. Another one than the installation's is refused, never converted. */
export const statedCurrency = z.string().regex(/^[A-Za-z]{3}$/)
  .describe("The currency you mean these amounts in, such as EUR. It must be the installation's own, which dial.payments.settings_get names; another one is refused and nothing is converted.").optional();
export const inOtherCurrency = (stated: string | undefined, currency: Currency) => stated !== undefined && stated.toLowerCase() !== currency;
export const otherCurrencyMessage = (currency: Currency) => `This Dial takes payment in ${currencyCode(currency)}. Nothing was converted or saved.`;
/** Why amounts cannot be sold in the installation's currency: they were meant in another, or Stripe refuses a charge so small. */
export function amountRefusal(amounts: Array<number | null>, stated: string | undefined, currency: Currency) {
  if (inOtherCurrency(stated, currency)) return { code: "other_currency" as const, message: otherCurrencyMessage(currency) };
  if (amounts.some(amount => amount !== null && amount < minimumCents(currency))) return { code: "below_minimum" as const, message: `Stripe charges at least ${minimumText(currency)}. Nothing was saved.` };
  return undefined;
}
export const eventPriceInputSchema = z.object({
  amountCents: cents.nullable(),
  durationPrices: z.array(z.object({ durationMinutes: z.number().int().min(5).max(480), amountCents: cents })).max(4),
  currency: statedCurrency,
}).strict();
export type EventPriceInput = z.infer<typeof eventPriceInputSchema>;

export function eventPrice(rows: PriceRow[], currency: Currency): EventPrice {
  return {
    amountCents: rows.find(row => row.durationMinutes === 0)?.amountCents ?? null,
    durationPrices: rows.filter(row => row.durationMinutes !== 0).sort((a, b) => a.durationMinutes - b.durationMinutes),
    currency,
  };
}

/** Every priced duration must be one the event offers, and a per-duration price covers every offered option
 * unless an event price applies to the rest. */
export function validatePrice(input: EventPriceInput, offeredDurations: number[]) {
  const durations = input.durationPrices.map(entry => entry.durationMinutes);
  if (new Set(durations).size !== durations.length || durations.some(duration => !offeredDurations.includes(duration))) return false;
  return input.amountCents !== null || durations.length === 0 || offeredDurations.every(duration => durations.includes(duration));
}
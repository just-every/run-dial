import type { DeskMoney } from "../core/shared/desk-money";

const text = (cents: number) => (cents / 100).toFixed(2);

/** The amount a move wrote down, or null when it states none that can be counted to the cent. A download keeps the old
 * service's own words, so an amount or a currency can be missing, and 79.999 is not 80.00. */
function earlierMoney(words: string) {
  const [, amount, unit] = /^(\d{1,9}(?:\.\d{1,2}0*)?) ([A-Za-z]{3}) through /u.exec(words) ?? [];
  return amount && unit ? { cents: Math.round(Number(amount) * 100), currency: unit.toUpperCase() } : null;
}

/** What came in for a visit that took place, and what is open on the price the caller gave. Nothing is converted or
 * guessed: what cannot be weighed against that price leaves `remaining` null and a question for a person. */
export function visitBalance({ reference, imported, earlier, desk, price, currency, taxable, unreachable }: { reference: string; imported: boolean; earlier: string | undefined; desk: DeskMoney[]; price: number | undefined; currency: string; taxable: boolean; unreachable: boolean }) {
  const old = earlier === undefined ? undefined : earlierMoney(earlier), deskTotals = new Map<string, number>();
  for (const entry of desk) deskTotals.set(entry.currency, (deskTotals.get(entry.currency) ?? 0) + entry.amountCents);
  const received = [
    ...(old === undefined ? [] : [{ from: "old_service", amount: old && text(old.cents), currency: old && old.currency }]),
    ...[...deskTotals].map(([unit, cents]) => ({ from: "desk", amount: text(cents), currency: unit })),
  ];
  const known = (old?.currency === currency ? old.cents : 0) + (deskTotals.get(currency) ?? 0);
  const foreign = received.some(entry => entry.currency !== null && entry.currency !== currency && entry.amount !== "0.00");
  const doubts = [
    ...(old === null ? ["The old booking service recorded a payment without an amount and currency Dial can read. Ask the owner to look it up there."] : []),
    ...(old?.cents === 0 ? ["The old booking service recorded a payment of nothing, as it may for a coupon or a package. Ask the owner whether the visit was free."] : []),
    ...(foreign ? [`Money came in in another currency than ${currency}, and Dial converts nothing. Ask the owner what it counts for.`] : []),
  ];
  const settled = price !== undefined && known >= price, remaining = price === undefined || (!settled && doubts.length) ? null : Math.max(price - known, 0);
  const needsPerson = [
    ...(imported && earlier === undefined && !settled ? ["This visit moved in, and its saved record states no payment. That does not prove that nothing was paid at the old booking service. Ask the owner to look there before a bill is written."] : []),
    ...(price === undefined ? ["No price was given for this visit. Ask the owner for it, and never take the amount received for the price."] : []),
    ...(settled ? known > price || foreign || old === null ? ["More came in than the price. It can be tax, a tip or another visit. Ask the owner, and give nothing back by yourself."] : [] : doubts),
    ...(remaining ? [`${text(remaining)} ${currency} is open on the price you gave. Ask the owner whether to charge it.`] : []),
    ...(taxable && remaining !== null ? ["The price states no tax. Ask the owner whether the money received covers the tax."] : []),
    ...(unreachable && !settled ? ["This client has no email address, so no system can mail them a bill. If the owner wants one, have the desk hand it over."] : []),
  ];
  return { state: settled ? "settled" : remaining === null ? "unknown" : "part_paid", price: price === undefined ? null : text(price), currency, received,
    remaining: remaining === null ? null : text(remaining), needsPerson,
    // The same reference as a bill of this read, so a bill written by hand is never a second one for the visit.
    ...(settled ? {} : { reference }) };
}

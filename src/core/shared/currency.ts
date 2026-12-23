/** The currencies Dial takes payment in, shared by the Worker and the browser. Each has exactly two decimals, so an
 * amount in minor units is a hundredth everywhere. The minimum is the smallest charge Stripe documents for it, and
 * never below the 0.50 the payment tables accept. */
const offered = {
  usd: { name: "US dollar", minimumCents: 50 },
  aed: { name: "UAE dirham", minimumCents: 200 },
  aud: { name: "Australian dollar", minimumCents: 50 },
  cad: { name: "Canadian dollar", minimumCents: 50 },
  chf: { name: "Swiss franc", minimumCents: 50 },
  czk: { name: "Czech koruna", minimumCents: 1500 },
  dkk: { name: "Danish krone", minimumCents: 250 },
  eur: { name: "Euro", minimumCents: 50 },
  gbp: { name: "British pound", minimumCents: 50 },
  hkd: { name: "Hong Kong dollar", minimumCents: 400 },
  huf: { name: "Hungarian forint", minimumCents: 17500 },
  mxn: { name: "Mexican peso", minimumCents: 1000 },
  nok: { name: "Norwegian krone", minimumCents: 300 },
  nzd: { name: "New Zealand dollar", minimumCents: 50 },
  pln: { name: "Polish zloty", minimumCents: 200 },
  ron: { name: "Romanian leu", minimumCents: 200 },
  sek: { name: "Swedish krona", minimumCents: 300 },
  sgd: { name: "Singapore dollar", minimumCents: 50 },
} as const;

/** Stripe's lower-case code. Stored with every price, hold, payment and movement. */
export type Currency = keyof typeof offered;
export const currencies = Object.keys(offered) as Currency[];
export const isCurrency = (value: unknown): value is Currency => typeof value === "string" && Object.hasOwn(offered, value);
export const currencyName = (currency: Currency) => offered[currency].name;
export const minimumCents = (currency: Currency) => offered[currency].minimumCents;
/** Upper case, as people and the company policy write it. */
export const currencyCode = (currency: string) => currency.toUpperCase();

const symbols: Partial<Record<Currency, string>> = { usd: "$", eur: "€", gbp: "£" };

/** An amount as the language of the text around it writes it. US dollars keep the one form Dial has always printed. */
export function formatMoney(amountCents: number, currency: Currency, language = "en") {
  if (currency === "usd") return `$${(amountCents / 100).toFixed(2)} USD`;
  return new Intl.NumberFormat(language === "en" ? "en-US" : language, { style: "currency", currency: currencyCode(currency), minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(amountCents / 100).replace(/[\u00a0\u202f]/gu, " ");
}

/** What Stripe reports about its own fees and payouts is in the account's settlement currency, which can be one Dial does not sell in. */
export function formatStripeAmount(amount: number, currency: string) {
  if (isCurrency(currency)) return formatMoney(amount, currency);
  const digits = new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode(currency) }).resolvedOptions().maximumFractionDigits ?? 2;
  return `${(amount / 10 ** digits).toFixed(digits)} ${currencyCode(currency)}`;
}
/** One currency's amounts, for a page or mail that states several. */
export const moneyIn = (currency: Currency, language?: string) => (amountCents: number) => formatMoney(amountCents, currency, language);
/** An amount exactly as the owner typed it, for the question that asks before it is saved. */
export const typedAmount = (value: string, currency: Currency) => currency === "usd" ? `$${value}` : `${value} ${currencyCode(currency)}`;

/** The smallest amount Stripe charges, as Dial's messages state it. */
export function minimumText(currency: Currency) {
  const symbol = symbols[currency], amount = (minimumCents(currency) / 100).toFixed(2);
  return symbol ? `${symbol}${amount}` : `${amount} ${currencyCode(currency)}`;
}

/** Why Dial does not take payment in a currency, said when it is chosen. */
export function currencyRefusal(code: string) {
  const name = currencyCode(code);
  if (!/^[A-Z]{3}$/u.test(name)) return "Enter a three-letter currency code, such as EUR.";
  let digits: number | undefined;
  try { digits = new Intl.NumberFormat("en-US", { style: "currency", currency: name }).resolvedOptions().maximumFractionDigits; } catch { digits = undefined; }
  if (digits === 0) return `Dial does not take payment in ${name}. It has no smaller unit, and Dial counts every amount in hundredths.`;
  if (digits === 3) return `Dial does not take payment in ${name}. It has a thousandth as its smallest unit, and Dial counts every amount in hundredths.`;
  return `Dial does not take payment in ${name}. Choose one of ${currencies.map(currencyCode).join(", ")}.`;
}

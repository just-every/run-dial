import type { Currency } from "../../shared/currency";

/** Stripe Checkout Session parameters for a payment hold (PAY-001, PAY-003). */
export type CheckoutInput = {
  holdId: string; mode: "payment" | "setup"; amountCents: number; currency: Currency; taxCents: number; taxSummary: string | null; deposit: boolean; saveCard: boolean;
  eventTitle: string; durationMinutes: number; returnUrl: string; customerEmail: string; achEnabled: boolean; expiresAt: number; approval?: boolean;
};

/** Bank debits and vouchers Stripe settles days later. A held slot waits minutes, so Checkout never offers them. */
const delayedMethods: Partial<Record<Currency, { debits: string[]; vouchers?: string[] }>> = {
  usd: { debits: ["us_bank_account"] }, eur: { debits: ["sepa_debit"], vouchers: ["multibanco"] }, gbp: { debits: ["bacs_debit"] },
  aud: { debits: ["au_becs_debit"] }, nzd: { debits: ["nz_bank_account"] }, cad: { debits: ["acss_debit"] }, mxn: { debits: [], vouchers: ["oxxo"] },
};
export function withoutDelayedMethods(currency: Currency, mode: "payment" | "setup" = "payment"): Record<string, string> {
  const { debits = [], vouchers = [] } = delayedMethods[currency] ?? {};
  return Object.fromEntries([...debits, ...(mode === "payment" ? vouchers : [])].map((method, index) => [`excluded_payment_method_types[${index}]`, method]));
}

export function checkoutParams(input: CheckoutInput): Record<string, string> {
  const common = {
    success_url: `${input.returnUrl}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${input.returnUrl}&canceled=1`,
    expires_at: String(input.expiresAt),
    client_reference_id: input.holdId,
    customer_email: input.customerEmail,
    "metadata[dial_hold_id]": input.holdId,
    ...(input.approval ? { "allowed_payment_method_types[0]": "card", "allowed_payment_method_types[1]": "link" } : {}),
  };
  // Nothing is due at booking: Checkout in setup mode creates the SetupIntent that saves the consented card.
  if (input.mode === "setup") return { ...common, mode: "setup", currency: input.currency, customer_creation: "always", ...(input.approval ? {} : withoutDelayedMethods(input.currency, "setup")), "setup_intent_data[metadata][dial_hold_id]": input.holdId };
  const name = `${input.deposit ? "Deposit: " : ""}${input.eventTitle} (${input.durationMinutes} minutes)`;
  return {
    ...common,
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": input.currency,
    "line_items[0][price_data][unit_amount]": String(input.amountCents),
    "line_items[0][price_data][product_data][name]": name.slice(0, 250),
    // PAY-005: the sales tax Stripe Tax calculated and Dial showed before payment, charged as its own line.
    ...(input.taxCents > 0 ? { "line_items[1][quantity]": "1", "line_items[1][price_data][currency]": input.currency, "line_items[1][price_data][unit_amount]": String(input.taxCents), "line_items[1][price_data][product_data][name]": `Sales tax${input.taxSummary ? ` (${input.taxSummary})` : ""}`.slice(0, 250) } : {}),
    // Stripe manages Checkout's methods (cards, Apple Pay, Google Pay, Link) from the account's Dashboard and
    // refuses payment_method_types; ACH Direct Debit, which exists in US dollars only, is excluded unless the host
    // enabled it in Dial, and always when a card is saved for stated fees.
    ...(input.approval || input.currency === "usd" && input.achEnabled && !input.saveCard ? {} : withoutDelayedMethods(input.currency)),
    "payment_intent_data[metadata][dial_hold_id]": input.holdId,
    ...(input.approval ? { "payment_intent_data[capture_method]": "manual" } : {}),
    // The invitee's consent lets Stripe keep the card from this payment for a later off-session fee.
    ...(input.saveCard ? { "payment_intent_data[setup_future_usage]": "off_session", customer_creation: "always" } : {}),
  };
}

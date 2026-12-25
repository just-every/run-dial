import { moneyIn } from "../../shared/currency";
import { priceForDuration, type EventPrice } from "../../shared/event-price";
import { balanceDueAt, cancellationOutcome, cancellationPolicyLines, cardConsentText, cardConsentVersion, cardRequired, dueNowTaxCents, freeWindowEndsAt, noPaymentTerms, termsSnapshot, type PaymentTerms, type TermsSnapshot } from "../../shared/payment-terms";
import type { BookingMoney } from "../payments";
import type { PaymentSummary } from "./types";

/** A booking paid before PAY-003, or invoiced (PAY-005), carries no terms: it reads as its amount with no cancellation policy. */
function snapshotOf(money: BookingMoney): TermsSnapshot {
  return money.snapshot ?? termsSnapshot(noPaymentTerms(money.ledger.currency), money.payment?.amountCents ?? money.movements.find(movement => movement.kind === "invoice")?.amountCents ?? 0);
}

/** The receipt and manage page's view of the booking's money, from the same ledger the operator record reads. */
export function paymentSummary(money: BookingMoney | undefined, startAt: string, open: boolean, now: string, businessName: string): PaymentSummary | undefined {
  if (!money) return undefined;
  const invoice = money.movements.find(movement => movement.kind === "invoice" && movement.invoiceUrl && movement.status !== "failed");
  // PAY-005: the receipt page lists each payment with its tax and Stripe reference, as its receipt email does.
  const payments = [
    ...(money.payment ? [{ kind: money.payment.kind as string, amountCents: money.payment.amountCents, taxCents: money.payment.taxCents, reference: money.payment.checkoutSessionId, paidAt: money.payment.paidAt }] : []),
    ...money.movements.filter(movement => movement.status === "succeeded" && movement.kind !== "refund").map(movement => ({ kind: movement.kind as string, amountCents: movement.amountCents, taxCents: movement.taxCents, reference: movement.processorRef ?? "", paidAt: movement.updatedAt })),
  ];
  const snapshot = snapshotOf(money), { ledger } = money;
  const outcome = cancellationOutcome(snapshot, startAt, now, money.movedLate);
  const cardSaved = Boolean(money.consent?.paymentMethodId);
  return {
    amountCents: money.payment?.amountCents ?? 0, currency: ledger.currency, reference: money.payment?.checkoutSessionId ?? "",
    kind: money.payment ? money.payment.kind : money.consent ? "setup" : "invoice",
    priceCents: ledger.priceCents, paidCents: ledger.paidCents, refundedCents: ledger.refundedCents, feesCents: ledger.feesCents, netCents: ledger.netCents,
    taxCents: ledger.taxCents, taxSummary: money.payment?.taxSummary ?? snapshot.taxSummary, businessName, payments,
    ...(invoice ? { invoice: { url: invoice.invoiceUrl!, number: invoice.invoiceNumber, amountCents: invoice.amountCents, taxCents: invoice.taxCents, paid: invoice.status === "succeeded" } } : {}),
    balanceDueCents: ledger.balanceDueCents, balanceDueAt: ledger.balanceDueCents > 0 ? balanceDueAt(snapshot, startAt) : null,
    ...(money.balanceUrl ? { balanceUrl: money.balanceUrl } : {}),
    freeWindowEndsAt: money.movedLate ? null : freeWindowEndsAt(snapshot, startAt),
    policy: cancellationPolicyLines(snapshot, money.movedLate),
    cardSaved,
    movements: money.movements.map(movement => ({ kind: movement.kind, amountCents: movement.amountCents, status: movement.status, createdAt: movement.createdAt, reference: movement.processorRef })),
    ...(open ? { cancellation: outcome.kind === "refund" ? { outcome: "refund" as const, amountCents: ledger.refundableCents }
      : outcome.kind === "late_fee" && cardSaved ? { outcome: "late_fee" as const, amountCents: outcome.feeCents } : { outcome: "none" as const, amountCents: 0 } } : {}),
  };
}

/** What the booking step shows before anything is held: the price, what is due now, the balance and its due
 * time, the cancellation policy and, for stated fees, the unchecked consent the invitee must give. */
export function selectionPayment(price: EventPrice, terms: PaymentTerms, durationMinutes: number, startAt: string, taxEnabled: boolean) {
  const amountCents = priceForDuration(price, durationMinutes), saveCard = cardRequired(terms);
  if (amountCents === undefined && !saveCard) return undefined;
  const snapshot = termsSnapshot(terms, amountCents ?? 0);
  return {
    amountCents: snapshot.dueNowCents, currency: snapshot.currency, mode: snapshot.dueNowCents > 0 ? "payment" as const : "setup" as const,
    priceCents: snapshot.priceCents, depositCents: snapshot.depositCents, balanceCents: snapshot.balanceCents,
    balanceDueAt: balanceDueAt(snapshot, startAt), freeWindowEndsAt: freeWindowEndsAt(snapshot, startAt), policy: cancellationPolicyLines(snapshot),
    // PAY-005: with Stripe Tax on, the invitee's billing address prices the sales tax before anything is held.
    taxRequired: taxEnabled && snapshot.priceCents > 0,
    ...(saveCard ? { consent: { version: cardConsentVersion(snapshot), text: cardConsentText(snapshot), lateCancelFeeCents: snapshot.lateCancelFeeCents, noShowFeeCents: snapshot.noShowFeeCents } } : {}),
  };
}

/** The same payment lines for a recipient who reads another language. */
export type PaymentMailLines = (language?: string) => ReturnType<typeof paymentMailFacts>;

/** The payment lines of confirmation and change mails: the first payment, the balance and the policy, with each amount
 * as the mail's language writes it. */
export function paymentMailFacts(money: { amountCents: number; reference: string; snapshot: TermsSnapshot; balanceUrl?: string; businessName?:string }, startAt: string, language?: string) {
  const { snapshot } = money, shown = moneyIn(snapshot.currency, language);
  const due = balanceDueAt(snapshot, startAt), tax = dueNowTaxCents(snapshot), balanceTax = snapshot.taxCents - tax;
  return {
    amount: shown(money.amountCents), reference: money.reference,
    ...(money.businessName ? {businessName:money.businessName} : {}),
    kind: snapshot.dueNowCents === 0 ? "setup" as const : snapshot.depositCents > 0 ? "deposit" as const : "payment" as const,
    ...(tax > 0 ? { tax: `${shown(tax)} included${snapshot.taxSummary ? ` (${snapshot.taxSummary})` : ""}` } : money.businessName && snapshot.currency === "usd" ? {tax:"None"} : {}),
    ...(snapshot.balanceCents > 0 && due ? { balance: shown(snapshot.balanceCents + balanceTax), balanceDueAt: due, ...(money.balanceUrl ? { balanceUrl: money.balanceUrl } : {}) } : {}),
    policy: cancellationPolicyLines(snapshot),
  };
}

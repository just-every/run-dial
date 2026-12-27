import { moneyIn } from "../../../shared/currency";
import { creditLabel, creditOutcome } from "../../../shared/credit-words";
import type { AppointmentCredit } from "../../payments";
import { format } from "./flow-shell";
import type { PaymentSummaryView, SelectionPayment } from "./types";

function Policy({ lines }: { lines: string[] }) {
  return <section className="pb-change-terms" aria-label="Cancellation policy"><h2>Cancellation policy</h2>{lines.map(line => <p key={line}>{line}</p>)}</section>;
}

/** The pay step (PAY-001, PAY-003): what is charged now, the balance and when it is due, the cancellation policy,
 * and the unchecked consent a booking with stated fees needs before anything is held. */
export function PayStepNotice({ payment, timezone, consented, onConsent, error, approval = false, credit }: { credit?: { discountCents: number; dueNowCents: number }; approval?: boolean; payment: SelectionPayment; timezone: string; consented: boolean; onConsent(value: boolean): void; error?: string }) {
  const shown = moneyIn(payment.currency), dollars = payment.currency === "usd";
  return <div className="pb-pay-step" role="note">
    <p className="pb-pay-amount">{credit ? credit.dueNowCents === 0 ? "Covered by appointment credit" : `${shown(credit.dueNowCents)} after credit` : payment.mode === "setup" ? "Nothing to pay now" : `${approval ? "Authorize " : ""}${shown(payment.amountCents)}${payment.taxRequired ? " plus sales tax" : ""}`}</p>
    {!credit && payment.depositCents > 0 && payment.balanceDueAt ? <p>This is a deposit on the {shown(payment.priceCents)} price. The balance of {shown(payment.balanceCents)} is due by {format(payment.balanceDueAt, timezone)}; {approval ? "Dial emails you a link to pay the balance after approval and capture." : "Dial emails you a link to pay it."}</p> : null}
    {credit ? <p>{shown(credit.discountCents)} of appointment credit applies to this booking. {credit.dueNowCents ? "Pay the remaining amount securely on Stripe. Your booking confirms after Stripe confirms the payment." : "Confirm below to use your credit and book this time."}</p> : <p>{approval ? payment.mode === "setup" ? "Save your card securely with Stripe and agree to the stated fees before requesting approval. Nothing is charged before approval. If the host declines or the request expires, the saved card is detached." : `Authorize a hold using a card or Link on Stripe Checkout. ${dollars ? "ACH Direct Debit and other" : "Other"} methods are unavailable because approval requires a card or Link that supports authorization. Finish within 10 minutes. Nothing is charged until the host approves; your booking confirms only after Stripe confirms the capture. Decline, expiry or host cancellation releases the authorization. Dial never sees your card number.` : payment.mode === "setup" ? "Stripe saves your card on its secure page; nothing is charged now. Dial never sees your card number." : `You pay securely on Stripe Checkout (${dollars ? "card, Apple Pay, Google Pay or Link; US bank account when the host allows it" : "card, Apple Pay, Google Pay, Link or another method shown there"}). Your time is held for 10 minutes while you pay, and the booking is confirmed as soon as Stripe confirms the payment. Dial never sees your card number.`}</p>}
    <Policy lines={payment.policy} />
    {payment.consent ? <label className="pb-consent"><input type="checkbox" checked={consented} aria-invalid={Boolean(error)} aria-describedby={error ? "card-consent-error" : undefined} onChange={event => onConsent(event.target.checked)} /><span>{payment.consent.text}</span></label> : null}
    {error ? <p id="card-consent-error" className="pb-field-error">{error}</p> : null}
  </div>;
}

/** The booking's money on the receipt and manage page: what was paid, the balance and its link, refunds and fees,
 * and the cancellation policy it was booked under. */
const paymentLabels: Record<string, string> = { payment: "Payment", deposit: "Deposit", balance: "Balance", invoice: "Invoice payment", late_cancel_fee: "Late-cancellation fee", no_show_fee: "No-show fee" };

export function PaymentSummary({ payment, timezone, open = true }: { payment: PaymentSummaryView; timezone: string; open?: boolean }) {
  const shown = moneyIn(payment.currency), payments = payment.payments && payment.payments.length > 1 ? payment.payments : undefined;
  return <div className="pb-payment-summary">
    {payment.businessName ? <p>Paid to {payment.businessName}</p> : null}
    {payment.kind === "invoice" && payment.invoice ? <p><strong>{payment.invoice.paid ? "Invoice paid" : "Invoice issued"} {shown(payment.invoice.amountCents)}</strong>{payment.invoice.number ? <> · Invoice <code>{payment.invoice.number}</code></> : null}</p>
      : payments ? null : <p><strong>{payment.kind === "setup" ? "Card saved with Stripe for the stated fees" : `${payment.kind === "deposit" ? "Deposit paid" : "Paid"} ${shown(payment.amountCents)}`}</strong>{payment.reference ? <> · Stripe reference <code>{payment.reference}</code></> : null}</p>}
    {payments ? <ul aria-label="Payments">{payments.map(entry => <li key={`${entry.kind}:${entry.reference}`}>{paymentLabels[entry.kind] ?? entry.kind}: {shown(entry.amountCents)}{entry.taxCents ? ` (sales tax ${shown(entry.taxCents)})` : ""} · <code>{entry.reference}</code></li>)}</ul> : null}
    {payment.taxCents ? <p>Sales tax included: {shown(payment.taxCents)}{payment.taxSummary ? ` (${payment.taxSummary})` : ""}</p> : null}
    {payment.invoice && !payment.invoice.paid && open ? <p>Invoice {payment.invoice.number ?? ""} for {shown(payment.invoice.amountCents)}: <a href={payment.invoice.url}>Pay the invoice on Stripe</a></p> : null}
    {payment.balanceDueCents > 0 && payment.balanceDueAt ? <p>Balance due: {shown(payment.balanceDueCents)} by {format(payment.balanceDueAt, timezone)}.{payment.balanceUrl && open ? <> <a href={payment.balanceUrl}>Pay the balance</a></> : null}</p> : null}
    {payment.paidCents !== payment.amountCents ? <p>Paid in all: {shown(payment.paidCents)}</p> : null}
    {payment.feesCents ? <p>Fees charged: {shown(payment.feesCents)}</p> : null}
    {payment.refundedCents ? <p>Refunded: {shown(payment.refundedCents)}</p> : null}
    <Policy lines={payment.policy} />
  </div>;
}

/** The manage page's confirmation names what cancelling now does to the money. */
export function cancelPrompt(payment?: PaymentSummaryView) {
  const outcome = payment?.cancellation, shown = moneyIn(payment?.currency ?? "usd");
  if (outcome?.outcome === "refund" && outcome.amountCents > 0) return `Cancel this booking? This cannot be undone. You are inside the free cancellation window, so Dial refunds ${shown(outcome.amountCents)} to your card automatically.`;
  if (outcome?.outcome === "late_fee") return `Cancel this booking? This cannot be undone. The free cancellation window has passed, so the ${shown(outcome.amountCents)} late-cancellation fee is charged to your saved card.`;
  if (payment && payment.paidCents > 0) return "Cancel this booking? This cannot be undone. Under this booking's policy Dial issues no automatic refund; the host can still refund you.";
  return "Cancel this booking? This cannot be undone.";
}

/** What a finished cancellation did to it. */
export function creditResult(credit?: AppointmentCredit) {
  return credit?.givenBack === undefined ? undefined : creditOutcome(credit.kind, credit.givenBack);
}

/** What cancelling now does to the package, membership, gift certificate or coupon that paid for the visit. */
export function creditPrompt(credit?: AppointmentCredit) {
  if (credit?.returnsOnCancel === undefined) return undefined;
  const name = creditLabel(credit.kind).toLowerCase();
  return credit.returnsOnCancel ? `What this visit used of your ${name} goes back to it.` : `What this visit used of your ${name} does not go back to it.`;
}

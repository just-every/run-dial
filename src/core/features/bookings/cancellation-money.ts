import { moneyIn } from "../../shared/currency";
import type { BookingMoney, CancellationPlan } from "../payments";

type Outcome = CancellationPlan["outcome"];
const windowClosed = "Cancelled after the free cancellation window.";

/** What a cancellation letter says about the money. The outcome was decided with the cancellation; every sum is read
 * from the booking's money when the letter is sent, so that the letter and the booking page say the same. */
export function cancellationMoney(money: BookingMoney, outcome: Outcome = { kind: "none", reason: "no_policy" }) {
  const { payment, consent, movements, ledger } = money, shown = moneyIn(ledger.currency);
  const notes = [...outcomeNotes(money, outcome), ...openNotes(money)];
  // An invoiced booking (PAY-005) has no first payment: its line is what the invoice collected, by invoice number.
  const invoice = movements.find(movement => movement.kind === "invoice");
  if (!payment && !consent && invoice) return { amount: shown(ledger.paidCents), reference: invoice.invoiceNumber ?? invoice.invoiceId ?? "", kind: "payment" as const, notes };
  return { amount: shown(payment?.amountCents ?? 0), reference: payment?.checkoutSessionId ?? "", kind: payment?.kind ?? "setup" as const, notes };
}

/** Confirmed, still asked for, or failed: a refund is called done only when Stripe says so. */
function refundNotes({ ledger, movements }: BookingMoney) {
  const shown = moneyIn(ledger.currency), done = ledger.refundedCents, paid = ledger.paidCents;
  const asked = ledger.charges.reduce((total, charge) => total + charge.refundedCents, 0) - done;
  const refused = movements.filter(movement => movement.kind === "refund" && movement.status === "failed").reduce((total, refund) => total + refund.amountCents, 0);
  // Money that went back in a later try is not missing any more.
  const failed = Math.min(refused, ledger.refundableCents);
  return [
    ...(done > 0 ? [`Refunded: ${shown(done)}${done < paid ? ` of the ${shown(paid)} paid` : ""}.`] : []),
    ...(asked > 0 ? [`Refund requested: ${shown(asked)}. Stripe has not confirmed it yet. The booking page shows it once it is done.`] : []),
    ...(failed > 0 ? [`A refund of ${shown(failed)} did not go through. It is for the host to settle.`] : []),
  ];
}

function outcomeNotes(money: BookingMoney, outcome: Outcome) {
  const { ledger, movements } = money, shown = moneyIn(ledger.currency), refunds = refundNotes(money);
  /** `kept` is said of money that stays with the host, `unpaid` when Stripe took none. */
  const rest = (kept: string, unpaid: string) => refunds.length ? refunds : [ledger.paidCents > 0 ? kept : unpaid];
  const nothingBack = `Nothing is refunded of the ${shown(ledger.paidCents)} paid.`, nothingPaid = "No online payment is recorded, so there is nothing to refund.";
  if (outcome.kind === "host_refund") return ["The host cancelled.", ...rest(nothingBack, nothingPaid),
    ...(outcome.reason === undefined ? [] : [`Reason: ${outcome.reason.replace(/[.\s]+$/u, "")}.`]), "No fee is charged."];
  if (outcome.kind === "refund") return ["Cancelled inside the free cancellation window.", ...rest(nothingBack, nothingPaid), "No fee is charged."];
  if (outcome.kind === "late_fee") {
    const fee = `late-cancellation fee of ${shown(outcome.feeCents)}`, state = movements.find(movement => movement.kind === "late_cancel_fee")?.status;
    return [windowClosed, state === "succeeded" ? `A ${fee} was charged to the saved card.` : state === "failed" ? `The ${fee} could not be charged to the saved card.` : `A ${fee} is being charged to the saved card.`,
      ...(ledger.paidCents > 0 ? rest("What was paid is not refunded.", "") : refunds)];
  }
  if (outcome.reason === "late_without_fee") return [windowClosed, ...rest("What was paid is not refunded.", "Nothing is charged.")];
  return [outcome.reason === "moved_late" ? "Cancelled after the booking had been moved once its free cancellation window had closed." : "This booking has no cancellation policy.",
    ...rest("Dial issues no automatic refund. The host can still refund it.", "Nothing is charged.")];
}

/** What could still be paid when the visit was cancelled. An invoice is void only once Stripe has said so, and one the
 * client never had a link to is not spoken of. */
function openNotes({ snapshot, movements }: BookingMoney) {
  const invoice = movements.find(movement => movement.kind === "invoice" && movement.invoiceUrl && movement.status === "failed" && movement.failureCode?.startsWith("void"));
  const balancePaid = movements.some(movement => movement.kind === "balance" && movement.status === "succeeded");
  return [
    ...(invoice ? [invoice.failureCode === "voided" ? "The open invoice is void and can no longer be paid."
      : "Please do not pay the invoice for this visit any more."] : []),
    ...(snapshot && snapshot.balanceCents > 0 && !balancePaid ? ["The balance is no longer due."] : []),
  ];
}

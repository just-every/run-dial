import type { BookingRecord } from "../bookings";
import { currencyCode, formatMoney } from "../../shared/currency";
import { visitReference } from "../../shared/desk-money";
import { noAddress } from "../../shared/no-address";
import type { BookingMoney } from "./money-service";
import type { Movement } from "./movements-repository";

const invoiceSteps = {
  issued: "Dial issued an invoice. Payment is unconfirmed. Check that invoice in Stripe for any amount still open.",
  pending: "Dial started an invoice but cannot confirm it was issued. Look it up at Stripe before taking payment: the client may be able to pay it.",
  voiding: "The visit was cancelled and Dial is still withdrawing its invoice at Stripe. Check it there before acting.",
  paid: "Stripe confirmed payment of this invoice. Do not bill the visit again.",
  part_refunded: "Part of the invoice payment was refunded. Check the refund with the owner before deciding whether anything is due.",
  refunded: "The invoice payment was refunded. Ask the owner why before deciding whether anything is due.",
  voided: "This invoice was voided. Check the cancellation and payment history with the owner.",
  failed: "Dial could not confirm the invoice or its withdrawal. Check its status in Stripe with the owner.",
  unknown: "The payment and refund records do not agree. Check the original invoice and refunds in Stripe with the owner.",
};

type Money = Pick<BookingMoney, "movements" | "ledger" | "reconciliation" | "snapshot">;
function invoiceState(invoice: Movement, refundedCents: number) {
  if (invoice.status === "failed") return invoice.failureCode === "voided" ? "voided" : invoice.failureCode === "void_pending" ? "voiding" : "failed";
  if (invoice.status === "pending") return invoice.invoiceId && invoice.invoiceUrl ? "issued" : "pending";
  return refundedCents === 0 ? "paid" : refundedCents < invoice.amountCents ? "part_refunded" : "refunded";
}

/** Only the signed payment and refund records describe the invoice. In particular, neither a desk note nor the
 * price supplied by the agent can settle it. Return no payment link, provider credentials or customer details. */
function invoiceSummary(invoice: Movement, money: Money, outside: boolean) {
  const { refundedCents } = money.ledger;
  // The ledger covers the whole booking. Do not assign a refund of another charge to this invoice.
  const uncertain = refundedCents > 0 && (invoice.status !== "succeeded" || refundedCents > invoice.amountCents
    || [...money.movements, ...money.reconciliation].some(row => row.kind === "refund" && row.status === "succeeded"
      && (!invoice.processorRef || row.sourceRef !== invoice.processorRef || row.currency !== invoice.currency)));
  const state = uncertain ? "unknown" : invoiceState(invoice, refundedCents);
  const check = money.movements.some(m => m.kind === "refund" && m.status === "pending")
    || money.reconciliation.some(f => f.disagreement || (f.kind === "refund" && f.status === "pending"));
  const next = [invoiceSteps[state],
    ...(check ? ["Compare the payment and any refunds with Stripe before acting."] : []),
    ...(outside ? ["Reconcile any desk or old service payments separately. They do not settle this invoice in Dial."] : []),
  ].join(" ");
  return { reference: visitReference(invoice.bookingId), state, amount: (invoice.amountCents / 100).toFixed(2),
    currency: currencyCode(invoice.currency), tax: (invoice.taxCents / 100).toFixed(2), refunded: uncertain ? null : (refundedCents / 100).toFixed(2), next };
}

/** Shared by the agent's list and the desk's offer and issue actions. A full-price invoice is unsafe even when
 * the outside payment was only a deposit, in a different currency or missing from an imported record. */
export function visitBilling(booking: BookingRecord, credited: boolean, money: Money | undefined = booking.money) {
  const desk = booking.deskMoney?.filter(entry => !entry.takenBackAt) ?? [];
  const earlier = booking.imported ? booking.answers.find(answer => answer.key === "imported_payment") : undefined;
  const movement = money?.movements.find(m => m.kind === "invoice");
  const invoice = movement && money ? invoiceSummary(movement, money, Boolean(desk.length || booking.imported)) : undefined;
  if (invoice) return { desk, earlier, invoice, reason: "dial_invoice" as const, next: invoice.next };
  if (booking.payment || money?.snapshot?.balanceCents || money?.movements.some(m => m.kind === "balance" || m.kind === "refund")) {
    const due = money?.ledger.balanceDueCents;
    let next = "Check the payment and any refunds in Dial before collecting anything.";
    if (due && money) next = `Dial still shows ${formatMoney(due, money.ledger.currency)} due after the deposit. Check the existing balance before collecting anything.`;
    if (desk.length) next += " A desk note does not change the balance in Dial.";
    return { desk, earlier, reason: "paid_upfront" as const, next };
  }
  if (credited) return { desk, earlier, reason: "credit_used" as const, next: "Credit was used on this booking. Check the redemption before billing." };
  const unreachable = noAddress(booking.inviteeEmail);
  const reason = earlier ? "paid_before_move" : booking.imported ? "check_old_service" : desk.length ? "desk_payment" : unreachable ? "no_address" : undefined;
  const steps = [];
  if (booking.imported) steps.push(earlier
    ? "Check the payment recorded before the move and any refunds at the old service."
    : "The old service supplied no payment record. Check there or with its payment processor before billing.");
  if (desk.length) steps.push("Check the desk receipts against the agreed price and currency. Confirm any remainder with the owner.");
  if (unreachable) steps.push("This client has no email address. Hand over any agreed bill at the desk.");
  return { desk, earlier, reason, next: steps.join(" ") };
}

export type VisitBilling = ReturnType<typeof visitBilling>;
export type VisitInvoice = ReturnType<typeof invoiceSummary>;

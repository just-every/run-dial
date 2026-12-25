import type { Movement, MovementsRepository } from "./movements-repository";
import { StripeApiError, type Invoice, type StripeApi } from "./stripe-api";

export const dueInDays = 7;

/** Writes one movement's invoice at Stripe and opens it for payment. A draft that an earlier attempt left is finished:
 * its total says which lines it already has, so none is added twice, however old the attempt is. */
export async function writeInvoice(live: { accountId: string; api: StripeApi }, movements: MovementsRepository, movement: Movement, customer: string, left: Invoice | undefined, words: { invoice: string; visit: string }) {
  const { currency, taxCents, taxSummary } = movement, netCents = movement.amountCents - taxCents;
  const draft = left ?? await live.api.createInvoice(live.accountId, { customer, currency, collection_method: "send_invoice", days_until_due: String(dueInDays), auto_advance: "false", description: words.invoice.slice(0, 500),
    "metadata[dial_movement_id]": movement.id, "metadata[dial_booking_id]": movement.bookingId }, `dial-invoice-${movement.id}-invoice`);
  if (!movement.invoiceId) await movements.attachInvoiceDraft(movement.id, draft.id);
  const written = left?.total ?? 0;
  if (![0, netCents, movement.amountCents].includes(written)) throw new StripeApiError(502, "invoice_amount_mismatch");
  if (written === 0) await live.api.createInvoiceItem(live.accountId, { customer, invoice: draft.id, amount: String(netCents), currency, description: words.visit.slice(0, 500) }, `dial-invoice-${movement.id}-item-0`);
  if (taxCents > 0 && written !== movement.amountCents) await live.api.createInvoiceItem(live.accountId, { customer, invoice: draft.id, amount: String(taxCents), currency, description: `Sales tax${taxSummary ? ` (${taxSummary})` : ""}`.slice(0, 500) }, `dial-invoice-${movement.id}-item-1`);
  return live.api.finalizeInvoice(live.accountId, draft.id, `dial-invoice-${movement.id}-finalize`);
}

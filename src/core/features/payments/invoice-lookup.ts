import type { Movement } from "./movements-repository";
import { StripeApiError, type Invoice, type StripeApi } from "./stripe-api";

/** The invoice Stripe holds for one movement, also when the answer that named it was lost. Undefined only when Stripe
 * says that it holds none: a read that fails throws, so silence is never taken for an answer. */
export async function findInvoice(api: StripeApi, movement: Movement, customerId: string | null): Promise<Invoice | undefined> {
  if (movement.invoiceId) {
    try { return await api.getInvoice(movement.accountId, movement.invoiceId); }
    catch (error) {
      if (error instanceof StripeApiError && error.status === 404) return undefined;
      throw error;
    }
  }
  // Without a customer only the time of the attempt narrows the search.
  const attempted = Math.floor(Date.parse(movement.createdAt) / 1000);
  const held = await api.listInvoices(movement.accountId, customerId ? { customer: customerId } : { "created[gte]": String(attempted - 300), "created[lte]": String(attempted + 86_400) });
  return held.find(invoice => invoice.metadata?.dial_movement_id === movement.id);
}

/** Whether the client can pay it, for the sum Dial recorded. */
export const payable = (invoice: Invoice, movement: Movement): invoice is Invoice & { hosted_invoice_url: string } =>
  ["open", "uncollectible"].includes(invoice.status) && invoice.total === movement.amountCents && invoice.currency === movement.currency && Boolean(invoice.hosted_invoice_url);

/** The reference of a payment Stripe took for exactly the sum Dial recorded. */
export const paidRef = (invoice: Invoice, movement: Movement) =>
  invoice.status === "paid" && invoice.amount_paid === movement.amountCents && invoice.currency === movement.currency ? invoice.payment_intent ?? invoice.id : undefined;

/** Stripe refused for good, as against an answer that was lost, is still being worked on, or belongs to another try. */
export const refusedForGood = (error: unknown): error is StripeApiError =>
  error instanceof StripeApiError && error.status >= 400 && error.status < 500 && error.status !== 409 && error.status !== 429 && error.code !== "idempotency_error";

import { findInvoice, paidRef, payable } from "./invoice-lookup";
import type { MoneyService } from "./money-service";
import type { Movement, MovementsRepository } from "./movements-repository";
import type { Invoice, StripeApi } from "./stripe-api";

/** What a look at Stripe found: `unknown` when Stripe could not be read, `ready` when the client can pay it (or has), and
 * otherwise what is left to do for it, or that it was voided there. */
export type Recovered = { kind: "unknown" | "none" | "voided" } | { kind: "draft"; invoice: Invoice } | { kind: "ready"; movement: Movement };

/** An invoice whose answer was lost is looked up at Stripe before Dial says anything about it, and what is found is
 * recorded. Nothing is made at Stripe here. */
export async function recoverInvoice(api: StripeApi, movements: MovementsRepository, service: MoneyService, movement: Movement): Promise<Recovered> {
  let invoice;
  try { invoice = await findInvoice(api, movement, await movements.customerOf(movement.id)); } catch { return { kind: "unknown" }; }
  if (!invoice) return { kind: "none" };
  if (invoice.status === "draft") return { kind: "draft", invoice };
  if (invoice.status === "void") {
    if (!await movements.fail(movement.id, "voided")) await movements.markVoid(movement.id, "voided");
    return { kind: "voided" };
  }
  const ref = paidRef(invoice, movement);
  if ((!ref && !payable(invoice, movement)) || !invoice.hosted_invoice_url) return { kind: "unknown" };
  if (!await movements.attachInvoice(movement.id, { id: invoice.id, number: invoice.number, url: invoice.hosted_invoice_url })) return { kind: "unknown" };
  if (ref) await service.settlePayment(movement, ref);
  return { kind: "ready", movement: (await movements.get(movement.id))! };
}

import { findInvoice, paidRef, refusedForGood } from "./invoice-lookup";
import type { MoneyRefusal } from "./money-service";
import type { Movement, MovementsRepository } from "./movements-repository";
import type { StripeApi } from "./stripe-api";

export const staleAfterMs = 2 * 60 * 1000;
type Live = { accountId: string; api: StripeApi };
/** Records a payment Stripe took for a cancelled booking and refunds it. */
type SettlePaid = (movement: Movement, ref: string) => Promise<void>;

/** D4: after a cancellation commits, its open invoice is voided and its open balance Checkout expired at Stripe, so
 * neither can be paid. One that never reached Stripe is simply closed. Without a live connection, or on a lost
 * response, the movement stays `void_pending` for the sweep. */
export async function voidAtStripe(movements: MovementsRepository, pending: Movement[], live: Live | { refusal: MoneyRefusal }, settlePaid: SettlePaid) {
  await Promise.all(pending.map(async movement => {
    if (movement.kind !== "invoice" && !movement.checkoutSessionId) return movements.markVoid(movement.id, "voided");
    if ("refusal" in live || live.accountId !== movement.accountId) return;
    try {
      if (movement.kind === "invoice") return await withdrawInvoice(movements, movement, live, settlePaid);
      await live.api.expireCheckoutSession(movement.accountId, movement.checkoutSessionId!);
      await movements.markVoid(movement.id, "voided");
    } catch (error) {
      if (refusedForGood(error)) await movements.markVoid(movement.id, movement.kind === "invoice" ? "void_final" : "void_refused");
    }
  }));
}

/** Stripe is asked first, because the answer that named the invoice may have been lost. A paid invoice is refunded and
 * never voided. */
async function withdrawInvoice(movements: MovementsRepository, movement: Movement, live: Live, settlePaid: SettlePaid) {
  const find = async () => findInvoice(live.api, movement, await movements.customerOf(movement.id));
  let invoice;
  try { invoice = await find(); } catch { return; }
  if (!invoice) {
    // An invoice still on its way to Stripe is found by a later sweep.
    if (Date.now() - Date.parse(movement.updatedAt) >= staleAfterMs) await movements.markVoid(movement.id, "voided");
    return;
  }
  if (invoice.status === "draft") {
    // Refused when it was sent meanwhile: the sweep then voids it.
    try { await live.api.deleteDraftInvoice(movement.accountId, invoice.id); } catch { return; }
  } else if (invoice.status !== "void" && invoice.status !== "paid") {
    try { await live.api.voidInvoice(movement.accountId, invoice.id, `dial-invoice-${movement.id}-void`); }
    catch (error) {
      const now = await find();
      if (now?.status !== "paid") throw error;
      invoice = now;
    }
  }
  const ref = paidRef(invoice, movement);
  if (ref) await settlePaid(movement, ref);
  else await movements.markVoid(movement.id, invoice.status === "paid" ? "void_final" : "voided");
}

import { createOpaqueToken, hashToken } from "../../platform/auth/tokens";
import type { Currency } from "../../shared/currency";
import { createId } from "../../shared/ids";
import type { RuntimeEnvironment } from "../../shared/runtime-env";
import type { PaymentsService, PendingMoney, Quote } from "../payments";
import { paymentMailFacts, type PaymentMailLines } from "./money-presentation";
import type { BookingsRepository } from "./repository";
import { askedByInvitee, type BookingClaim, type BookingEmail } from "./types";
import { StripeApiError } from "../payments";

export type PaymentStep = { checkoutUrl: string; returnUrl: string; amountCents: number; currency: Currency; expiresAt: string; mode: "payment" | "setup" };
export type PaidConfirmationResult = { kind: "payment_required"; payment: PaymentStep } | { kind: "payments_unavailable"; reason: string } | { kind: "slot_taken" | "blocked" | "payment_terms_changed" };

/** PAY-001: a paid event holds the slot through the BOOK-002 claim, then sends the invitee to Stripe Checkout.
 * PAY-003: the hold carries what the invitee was shown (price, deposit, balance, policy) and their card consent,
 * and Checkout charges only the amount due now, or only saves the consented card. Nothing confirms here; only
 * Stripe's signed event converts the hold into the booking. */
export async function beginPaidConfirmation(deps: { repository: BookingsRepository; payments: PaymentsService; runtime: RuntimeEnvironment; confirmationEmails(manageToken: string, payment: PaymentMailLines): Promise<BookingEmail[]> }, input: {
  claim: Omit<BookingClaim, "manageTokenHash" | "emails">; nonce: string; handle: string; slug: string; quote: Quote; durationMinutes: number; consent?: { version: string }; approval?:{windowHours:number;tokenHash:string;url:string};
}): Promise<PaidConfirmationResult> {
  const { payments, runtime } = deps, { quote } = input;
  const returnToken = await payments.returnToken(input.nonce), manageToken = await payments.manageToken(returnToken);
  const balanceSalt = quote.snapshot.balanceCents > 0 ? createOpaqueToken() : undefined;
  const returnUrl = returnPageUrl(runtime, input.handle, input.slug, returnToken);
  const money: PendingMoney = { snapshot: quote.snapshot, manageUrl: new URL(`/manage/${manageToken}`, runtime.APP_URL).toString(), ...(input.consent ? { consent: { version: input.consent.version, acceptedAt: input.claim.now } } : {}), ...(balanceSalt ? { balanceSalt } : {}),...(input.approval ? {approval:{...input.approval,returnUrl}} : {}) };
  const claim: BookingClaim = { ...input.claim, manageTokenHash: await hashToken(manageToken, runtime.SESSION_SECRET), emails: [], money };
  const holdId = createId(), timing = payments.holdTiming(Date.parse(input.claim.now));
  const outcome = await deps.repository.claimPaymentHold(claim, { id: holdId, kind: quote.mode, accountId: quote.accountId, amountCents: quote.amountCents, currency: quote.snapshot.currency, returnTokenHash: await payments.hashReturnToken(returnToken), ...timing })
    // The store refuses a hold in a currency the owner changed while this confirmation was on its way.
    .catch((error: unknown) => { if (error instanceof Error && error.message.includes("payment_currency_changed")) return "payment_terms_changed" as const; throw error; });
  if (outcome !== "claimed") return { kind: outcome };
  let session;
  try {
    session = await payments.openCheckout({ holdId, quote, eventTitle: claim.event.title, durationMinutes: input.durationMinutes, returnUrl, customerEmail: claim.invitee.email,approval:Boolean(input.approval),createdAt:input.claim.now });
  } catch(error) {
    if(!input.approval || error instanceof StripeApiError && error.status>=400 && error.status<500 && ![409,429].includes(error.status)) await payments.releaseHold(holdId, "checkout_unavailable");
    return { kind: "payments_unavailable", reason: "stripe_unavailable" };
  }
  const balanceUrl = balanceSalt ? new URL(`/manage/balance/${await payments.money.balanceToken(balanceSalt)}`, runtime.APP_URL).toString() : undefined;
  const paid = { amountCents: quote.amountCents, reference: session.id, snapshot: quote.snapshot, ...(balanceUrl ? { balanceUrl } : {}),...(input.approval ? {businessName:(await payments.settings({ eventId: claim.event.id })).effectiveBusinessName} : {}) };
  const facts: PaymentMailLines = language => paymentMailFacts(paid, claim.selection.startAt, language);
  await payments.attachCheckout(holdId, session, { ...claim, emails: askedByInvitee(await deps.confirmationEmails(manageToken, facts), claim.now) });
  return { kind: "payment_required", payment: { checkoutUrl: session.url!, returnUrl, amountCents: quote.amountCents, currency: quote.snapshot.currency, expiresAt: timing.expiresAt, mode: quote.mode } };
}

/** A replayed confirmation before Stripe's event returns the same pending payment; a released hold is over. */
export async function paidReplay(payments: PaymentsService, runtime: RuntimeEnvironment, nonceId: string, nonce: string, handle: string, slug: string): Promise<PaidConfirmationResult | { kind: "expired_nonce" } | undefined> {
  let hold = await payments.holdForNonce(nonceId);
  if (!hold) return undefined;
  if (hold.state === "released" || hold.state === "unbookable") return { kind: "expired_nonce" };
  if (!hold.checkoutUrl && hold.state==="held" && hold.claimJson && (JSON.parse(hold.claimJson) as BookingClaim).money?.approval) { try { hold=await payments.resumeApprovalCheckout(hold) ?? hold; } catch { return {kind:"payments_unavailable",reason:"payment_processing"}; } }
  const returnUrl = returnPageUrl(runtime, handle, slug, await payments.returnToken(nonce));
  return hold.checkoutUrl ? { kind: "payment_required", payment: { checkoutUrl: hold.checkoutUrl, returnUrl, amountCents: hold.amountCents, currency: hold.currency, expiresAt: hold.expiresAt, mode: hold.kind } } : { kind: "payments_unavailable", reason: "payment_processing" };
}

function returnPageUrl(runtime: RuntimeEnvironment, handle: string, slug: string, token: string) {
  const url = new URL(`/book/${handle}/${slug}/paid`, runtime.APP_URL);
  url.searchParams.set("return", token);
  return url.toString();
}

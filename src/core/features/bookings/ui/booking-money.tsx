import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { Badge, Button, Input, noticeClassName } from "../../../app/ui/primitives";
import { currencyCode, formatStripeAmount, moneyIn, typedAmount, type Currency } from "../../../shared/currency";
import { visitReference } from "../../../shared/desk-money";
import type { BookingMoney as Money } from "../../payments";
import { startTime } from "./operator-time";
import { useOperators } from "./use-operators";

const kinds: Record<string, string> = { balance: "Balance paid", invoice: "Invoice", refund: "Refund", late_cancel_fee: "Late-cancellation fee", no_show_fee: "No-show fee" };
type Offer = { priceCents: number; currency: Currency; taxRequired: boolean };
const actors: Record<string, string> = { invitee: "Invitee, balance link", policy: "Cancellation policy", operator: "Operator" };
const field = "grid gap-2 text-sm font-[650] text-ink";

/** PAY-003 on the booking record: what was shown and paid, every money movement with its actor, reason, time and
 * Stripe reference, and the host's refund and no-show fee actions. */
export function BookingMoney({ bookingId, timezone, noShow, onChanged }: { bookingId: string; timezone: string; noShow: boolean; onChanged(notice: string): Promise<void> }) {
  const [money, setMoney] = useState<Money | null>(), [offer, setOffer] = useState<Offer | null>(null), [error, setError] = useState(""), [working, setWorking] = useState(false);
  const [invoiceNote, setInvoiceNote] = useState(""), [invoiceLookup, setInvoiceLookup] = useState(false);
  const [address, setAddress] = useState({ line1: "", city: "", state: "", postalCode: "" }), [invoicing, setInvoicing] = useState(false);
  const [amount, setAmount] = useState(""), [reason, setReason] = useState(""), [refunding, setRefunding] = useState(false);
  const key = useRef(crypto.randomUUID());
  const { operators } = useOperators(Boolean(money?.movements.some(movement => movement.actorType === "operator")));
  const load = useCallback(async () => {
    try {
      const response = await api.api.app.bookings[":id"].money.$get({ param: { id: bookingId } });
      if (!response.ok) throw new Error(await errorMessage(response));
      const body = await response.json() as { money: Money | null; invoiceOffer: Offer | null; invoiceNote?: string; invoiceLookup?: boolean };
      setMoney(body.money); setOffer(body.invoiceOffer); setInvoiceNote(body.invoiceNote ?? ""); setInvoiceLookup(Boolean(body.invoiceLookup));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Payments could not be loaded. Refresh to try again."); }
  }, [bookingId]);
  useEffect(() => { void load(); }, [load]);
  async function act(run: () => Promise<Parameters<typeof errorMessage>[0] & { ok: boolean; json(): Promise<unknown> }>, done: string) {
    if (working) return;
    setWorking(true); setError("");
    try {
      const response = await run();
      if (!response.ok) {
        setError(await errorMessage(response));
        if (invoicing || invoiceLookup) { setInvoicing(false); setOffer(null); await load(); }
        return;
      }
      const result = await response.json() as { money: Money | null; reused?: boolean };
      setMoney(result.money); setOffer(null); setInvoicing(false);
      if (invoicing || invoiceNote) await load();
      key.current = crypto.randomUUID(); setRefunding(false); setAmount(""); setReason("");
      await onChanged(result.reused ? "This booking already has an invoice. No new invoice was sent." : done);
    } catch { setError("The result could not be received. Refresh before retrying; a retried refund with the same request is never repeated."); }
    finally { setWorking(false); }
  }
  if (money === undefined) return error ? <p role="alert" className={noticeClassName("error", "mt-5")}>{error}</p> : null;
  const currency = money?.ledger.currency ?? offer?.currency ?? "usd", shown = moneyIn(currency);
  const withTax = (amountCents: number, taxCents: number) => `${shown(amountCents)}${taxCents ? ` (sales tax ${shown(taxCents)})` : ""}`;
  const issue = (event: React.FormEvent) => {
    event.preventDefault();
    const billingAddress = offer?.taxRequired ? { line1: address.line1.trim(), city: address.city.trim(), state: address.state.trim().toUpperCase(), postalCode: address.postalCode.trim(), country: "US" as const } : undefined;
    if (billingAddress && (!billingAddress.line1 || !billingAddress.city || !/^[A-Z]{2}$/.test(billingAddress.state) || !/^\d{5}(-\d{4})?$/.test(billingAddress.postalCode))) { setError("Enter the invitee's billing address: street, city, two-letter state and ZIP code."); return; }
    void act(() => api.api.app.bookings[":id"].invoice.$post({ param: { id: bookingId }, json: { ...(offer ? { currency: offer.currency, priceCents: offer.priceCents } : {}), ...(billingAddress ? { billingAddress } : {}) } }), "Invoice issued and queued for email to the invitee.");
  };
  const invoiceForm = offer ? <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={issue} aria-label="Issue invoice">
    <p className="text-sm leading-6 text-soft sm:col-span-2">Invoice this booking for {shown(offer.priceCents)}{offer.taxRequired ? " plus sales tax at the invitee's billing address" : ""}. Stripe hosts the invoice and its payment page. Dial emails the link once, sends no reminder about it, and marks it paid only when Stripe confirms.</p>
    {offer.taxRequired ? <>{(["line1", "city", "state", "postalCode"] as const).map(name => <label key={name} className={field}>{{ line1: "Street address", city: "City", state: "State", postalCode: "ZIP code" }[name]}<Input value={address[name]} maxLength={name === "state" ? 2 : 200} disabled={working} onChange={event => setAddress(current => ({ ...current, [name]: event.target.value }))} /></label>)}</> : null}
    <div className="flex flex-wrap gap-3 sm:col-span-2"><Button type="submit" disabled={working}>{working ? "Issuing…" : "Issue invoice"}</Button><Button variant="quiet" type="button" disabled={working} onClick={() => setInvoicing(false)}>Cancel</Button></div>
  </form> : null;
  const note = offer || invoiceNote ? <>
    {invoiceNote && invoiceNote !== error ? <p className="mt-2 text-sm leading-6 text-soft">{invoiceNote}</p> : null}
    {offer ? <p className="mt-2 text-sm leading-6 text-soft">Check for payments or bills outside Dial before issuing an invoice.</p> : null}
    <p className="mt-2 text-sm text-soft">Visit reference <code className="break-all">{visitReference(bookingId)}</code></p>
    {invoiceLookup ? <Button className="mt-4" variant="secondary" type="button" disabled={working} onClick={() => void act(() => api.api.app.bookings[":id"].invoice.$post({ param: { id: bookingId }, json: {} }), "The invoice is issued and queued for email to the invitee.")}>{working ? "Looking…" : "Look it up at Stripe and send it"}</Button> : null}
  </> : null;
  if (money === null) return note || error ? <section className="mt-6 border-t border-line-soft pt-5" aria-label="Payments">
    <h3 className="font-bold text-ink">Payments</h3>
    {note}
    {error ? <p role="alert" className={noticeClassName("error", "mt-4")}>{error}</p> : null}
    {invoicing ? invoiceForm : offer ? <Button className="mt-4" variant="secondary" type="button" onClick={() => setInvoicing(true)}>Issue invoice</Button> : null}
  </section> : null;
  const { ledger, snapshot, consent, payment } = money;
  const noShowFee = snapshot?.noShowFeeCents ?? 0, charged = money.movements.some(movement => movement.kind === "no_show_fee");
  const refund = (event: React.FormEvent) => {
    event.preventDefault();
    const cents = Math.round(Number(amount) * 100);
    if (!Number.isInteger(cents) || cents < 1 || cents > ledger.refundableCents) { setError(`Enter an amount between ${typedAmount("0.01", currency)} and ${shown(ledger.refundableCents)}.`); return; }
    if (!reason.trim()) { setError("Give the reason for the refund."); return; }
    void act(() => api.api.app.bookings[":id"].refunds.$post({ param: { id: bookingId }, json: { amountCents: cents, reason: reason.trim(), idempotencyKey: key.current } }), `Refund of ${shown(cents)} sent to Stripe.`);
  };
  return <section className="mt-6 border-t border-line-soft pt-5" aria-label="Payments">
    <h3 className="font-bold text-ink">Payments</h3>
    {note}
    <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
      <Fact label="Price" value={shown(ledger.priceCents)} />
      {payment ? <Fact label={payment.kind === "deposit" ? "Deposit" : "Payment"} value={`${withTax(payment.amountCents, payment.taxCents)} · Stripe ${[payment.checkoutSessionId, payment.paymentIntentId].filter(Boolean).join(" · ")}`} /> : <Fact label="Payment" value="Nothing charged at booking" />}
      {snapshot?.balanceCents ? <Fact label="Balance" value={ledger.balanceDueCents ? `${shown(ledger.balanceDueCents)} due` : `${shown(snapshot.balanceCents)} paid`} /> : null}
      <Fact label="Paid" value={shown(ledger.paidCents)} /><Fact label="Fees" value={shown(ledger.feesCents)} />
      <Fact label="Refunded" value={shown(ledger.refundedCents)} /><Fact label="Net" value={shown(ledger.netCents)} />
      {ledger.taxCents ? <Fact label="Sales tax" value={`${shown(ledger.taxCents)} collected after refunds`} /> : null}
      <Fact label="Cancellation policy" value={snapshot?.freeWindowHours ? `Free until ${snapshot.freeWindowHours} hours before; late fee ${shown(snapshot.lateCancelFeeCents)}` : "None: no automatic refund or fee"} />
      <Fact label="Saved card" value={consent?.paymentMethodId ? `Consent ${consent.consentTextVersion} at ${startTime(consent.acceptedAt, timezone)} for a ${shown(consent.lateCancelFeeCents)} late fee and a ${shown(consent.noShowFeeCents)} no-show fee` : "None"} />
    </dl>
    {money.reconciliation.length ? <ol aria-label="Processor reconciliation" className="mt-5 grid gap-3 text-sm">{money.reconciliation.map(fact=><li key={fact.id} className="min-w-0 break-words rounded-xl bg-row p-3"><p>{fact.kind} · {formatStripeAmount(fact.amountCents,fact.currency)} · {fact.status} {fact.disagreement ? <Badge tone="warning">Needs attention</Badge> : null}</p><p className="break-all">Stripe {fact.processorRef}</p></li>)}</ol> : null}
    {money.movements.length ? <ol className="mt-5 grid gap-3 text-sm text-muted">{money.movements.map(movement => <li key={movement.id} className="min-w-0 break-words rounded-xl bg-row px-3.5 py-3">
      <p className="flex flex-wrap items-center gap-2 font-[650] text-ink">{kinds[movement.kind]} · {withTax(movement.amountCents, movement.taxCents)} <MovementBadge {...movement} /></p>
      <p>{actors[movement.actorType]}{movement.actorId ? ` ${operators.find(operator => operator.id === movement.actorId)?.email ?? movement.actorId}` : ""} · {startTime(movement.createdAt, timezone)}</p>
      <p>{movement.reason}{movement.failureCode ? ` · Stripe: ${movement.failureCode}` : ""}</p>
      {movement.processorRef ? <p>Stripe reference <code className="break-all">{movement.processorRef}</code></p> : null}
      {movement.invoiceUrl && movement.status !== "failed" ? <p>Invoice {movement.invoiceNumber ?? movement.invoiceId}: <a className="font-semibold underline underline-offset-4" href={movement.invoiceUrl}>Stripe-hosted invoice</a></p> : null}
    </li>)}</ol> : null}
    {error ? <p role="alert" className={noticeClassName("error", "mt-4")}>{error}</p> : null}
    <div className="mt-5 flex flex-wrap gap-3">
      {ledger.refundableCents > 0 && !refunding ? <Button variant="secondary" type="button" disabled={working} onClick={() => { setRefunding(true); setAmount((ledger.refundableCents / 100).toFixed(2)); }}>Refund</Button> : null}
      {noShow && noShowFee > 0 && consent?.paymentMethodId && !charged ? <Button variant="secondary" type="button" disabled={working} onClick={() => void act(() => api.api.app.bookings[":id"]["no-show-fee"].$post({ param: { id: bookingId } }), `No-show fee of ${shown(noShowFee)} charged.`)}>{working ? "Charging…" : `Charge no-show fee ${shown(noShowFee)}`}</Button> : null}
    </div>
    {refunding ? <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={refund} aria-label="Refund">
      <label className={field}>Amount ({currencyCode(currency)}, up to {shown(ledger.refundableCents)})<Input inputMode="decimal" value={amount} disabled={working} onChange={event => setAmount(event.target.value)} /></label>
      <label className={field}>Reason<Input value={reason} maxLength={500} disabled={working} onChange={event => setReason(event.target.value)} /></label>
      <div className="flex flex-wrap gap-3 sm:col-span-2"><Button type="submit" disabled={working}>{working ? "Refunding…" : "Send refund"}</Button><Button variant="quiet" type="button" disabled={working} onClick={() => setRefunding(false)}>Cancel</Button></div>
    </form> : null}
  </section>;
}

/** A cancellation closes a bill at Stripe. That is no failed payment. */
function MovementBadge({ status, failureCode }: Money["movements"][number]) {
  const closed = failureCode === "voided" ? "voided" : failureCode === "void_pending" ? "being voided" : undefined;
  return <Badge tone={status === "succeeded" ? "success" : status === "failed" && !closed ? "danger" : "warning"}>{closed ?? status}</Badge>;
}

function Fact({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><dt className="text-[13px] font-[650] text-muted">{label}</dt><dd className="mt-1 break-words text-[15px] text-ink">{value}</dd></div>; }

import { useEffect, useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";
import { formatMoney } from "../../../shared/currency";
import { creditAmount, creditLabel, type AppointmentCredit, type AppointmentProduct } from "./entitlement-summary";

/** Stripe sends the buyer back before its signed event may have arrived, so an unconfirmed purchase is read again. */
function PurchaseReturned({ handle, slug }: { handle: string; slug: string }) {
  const [bought, setBought] = useState<AppointmentCredit>(), [failed, setFailed] = useState(false);
  useEffect(() => {
    const session = new URLSearchParams(window.location.search).get("purchase");
    if (!session) return;
    let timer: number | undefined, active = true;
    const read = async (left: number) => {
      try {
        const response = await publicApi.api.public.book[":handle"][":slug"].purchases[":session"].$get({ param: { handle, slug, session } });
        if (!active) return;
        if (!response.ok) { setFailed(true); return; }
        const credit = await response.json() as AppointmentCredit;
        setBought(credit);
        if (credit.state === "pending" && left) timer = window.setTimeout(() => void read(left - 1), 3000);
      } catch { if (active) setFailed(true); }
    };
    void read(10);
    return () => { active = false; window.clearTimeout(timer); };
  }, [handle, slug]);
  if (failed) return <p className="pb-request-notice" role="status">Your purchase could not be read. Reload this page. Do not buy again before you have checked your card.</p>;
  if (!bought) return null;
  return <div className="pb-request-notice" role="status">{bought.state === "pending"
    ? <p>Waiting for Stripe to confirm your payment for {bought.name}. Reload this page in a minute. Do not buy it again.</p>
    : <p><strong>{bought.name} is paid.</strong> {creditAmount(bought, bought.balance)} ready to use. Choose a time, then under “Use appointment credit” enter your redemption code. If you no longer have it, choose “Email me a code” there.</p>}</div>;
}

/** Purchases are separate from selecting a time; Stripe alone activates the bought balance. */
export function AppointmentProducts({ handle, slug }: { handle: string; slug: string }) {
  const hydrated = useHydrated();
  const [products, setProducts] = useState<AppointmentProduct[]>([]), [email, setEmail] = useState("");
  const [working, setWorking] = useState(false), [error, setError] = useState("");
  const [purchase, setPurchase] = useState<{ code: string; checkoutUrl: string }>();
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    let active = true;
    void publicApi.api.public.book[":handle"][":slug"].products.$get({ param: { handle, slug } }).then(async response => {
      if (!response.ok) throw new Error(await errorMessage(response));
      const rows = await response.json() as AppointmentProduct[];
      if (active) setProducts(rows);
    }).catch(() => { if (active) setError("Appointment products could not be loaded. Reload this page to retry."); });
    return () => { active = false; };
  }, [handle, slug]);
  async function buy(product: AppointmentProduct) {
    if (working) return;
    setWorking(true); setError(""); setPurchase(undefined);
    const key = `${product.id}:${email.trim().toLowerCase()}`;
    if (!keys.current.has(key)) keys.current.set(key, crypto.randomUUID());
    try {
      const response = await publicApi.api.public.book[":handle"][":slug"].products[":product"].purchase.$post({ param: { handle, slug, product: product.id }, json: { email: email.trim(), idempotencyKey: keys.current.get(key)!, currency: product.currency } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      const value = await response.json() as { code: string; checkoutUrl: string };
      setPurchase(value);
    } catch { setError("The purchase could not be received. Retry with the same email to retrieve it."); }
    finally { setWorking(false); }
  }
  const returned = <PurchaseReturned handle={handle} slug={slug} />;
  if (!products.length) return <>{returned}{error ? <p role="status" className="pb-request-notice">{error}</p> : null}</>;
  return <>{returned}<details className="mt-6 rounded-2xl bg-row p-4 text-[15px] leading-6" aria-label="Appointment products"><summary className="cursor-pointer font-semibold max-sm:min-h-11 max-sm:py-2.5">Packages, memberships and gifts</summary>
    <p className="mt-3">Buy credit for this event, then book using your redemption code. Payment does not reserve a time.</p>
    <form className="pb-request-form" onSubmit={event => event.preventDefault()}><fieldset className="pb-request-fields" disabled={!hydrated || working}><legend>Buy appointment credit</legend><label className="sm:col-span-2">Purchase email<input type="email" aria-label="Purchase email" autoComplete="email" maxLength={320} value={email} onChange={event => { setEmail(event.target.value); setPurchase(undefined); }} /></label></fieldset>
      <ul className="mt-4 grid gap-3">{products.map(product => <li className="rounded-xl bg-card p-4" key={product.id}><h3 className="font-semibold">{product.name}</h3><p>{creditLabel(product.kind)} · {formatMoney(product.amountCents, product.currency)}{product.kind === "membership" ? " each month" : ""}</p><p>{product.kind === "gift" ? `${formatMoney(product.amountCents, product.currency)} in booking credit` : `${product.sessions} sessions${product.kind === "membership" ? " per paid month" : ""}`} · {product.kind === "membership" ? "Valid through the paid period" : `Valid for ${product.validityDays} days`}</p><button className="pb-secondary-button mt-3" type="button" disabled={!hydrated || working || !email.trim()} onClick={() => void buy(product)}>{working ? "Preparing purchase…" : `Buy ${product.name}`}</button></li>)}</ul>
    </form>
    {error ? <p role="alert" className="pb-field-error mt-3">{error}</p> : null}
    {purchase ? <div className="pb-request-notice" role="status"><p>Save your redemption code: <code className="break-all">{purchase.code}</code></p><p>Your balance activates after Stripe confirms payment. If you lose the code, you can have one sent to your purchase email when you book.</p><a className="pb-primary-link mt-3" href={purchase.checkoutUrl}>Continue purchase on Stripe</a></div> : null}
  </details></>;
}

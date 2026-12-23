import { useEffect, useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { formatMoney, type Currency } from "../../../shared/currency";
import { creditAmount, type AppointmentCredit } from "./entitlement-summary";
export type AppliedCredit = { entitlement: AppointmentCredit; discountCents: number; dueNowCents: number; currency: Currency; redemption: { code: string }; email: string };

export function BookingCredit({ handle, slug, email, durationMinutes, disabled, applied, onApply }: { handle: string; slug: string; email: string; durationMinutes: number; disabled: boolean; applied?: AppliedCredit; onApply(value: AppliedCredit | undefined): void }) {
  const [code, setCode] = useState(""), [error, setError] = useState(""), [mailed, setMailed] = useState("");
  const [working, setWorking] = useState<"" | "check" | "mail">(""), epoch = useRef(0);
  useEffect(() => { epoch.current++; setWorking(""); setError(""); setMailed(""); onApply(undefined); }, [email, durationMinutes, onApply]);
  const current = applied?.email === email ? applied : undefined;
  async function run(kind: "check" | "mail", failed: string, work: (live: () => boolean) => Promise<void>) {
    const read = ++epoch.current, live = () => read === epoch.current;
    setWorking(kind); setError(""); setMailed(""); onApply(undefined);
    try { await work(live); } catch { if (live()) setError(failed); }
    finally { if (live()) setWorking(""); }
  }
  const apply = () => run("check", "Your credit could not be checked. Retry before confirming.", async live => {
    const redemption = { code: code.trim() };
    const response = await publicApi.api.public.book[":handle"][":slug"].credit.$post({ param: { handle, slug }, json: { email: email.trim(), ...redemption, durationMinutes } });
    if (!live()) return;
    if (!response.ok) { setError(await errorMessage(response)); return; }
    const result = await response.json() as Omit<AppliedCredit, "redemption" | "email">;
    if (live()) onApply({ ...result, redemption, email });
  });
  const mail = () => run("mail", "The code could not be requested. Try again.", async live => {
    const response = await publicApi.api.public.book[":handle"][":slug"].credit.code.$post({ param: { handle, slug }, json: { email: email.trim() } });
    if (!live()) return;
    if (response.ok) setMailed(email.trim()); else setError(await errorMessage(response));
  });
  const busy = disabled || Boolean(working);
  return <fieldset className="pb-request-fields" disabled={busy}><legend>Use appointment credit</legend>
    <label className="sm:col-span-2">Redemption code<input aria-label="Redemption code" autoComplete="off" maxLength={200} value={code} onChange={event => { setCode(event.target.value); onApply(undefined); setError(""); }} /></label>
    <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><button type="button" className="pb-secondary-button" disabled={busy || !email.trim() || !code.trim()} onClick={() => void apply()}>{working === "check" ? "Checking balance…" : "Check and apply credit"}</button><button type="button" className="pb-quiet-button" disabled={busy || !email.trim()} onClick={() => void mail()}>{working === "mail" ? "Requesting code…" : "Email me a code"}</button>{current ? <button type="button" className="pb-quiet-button" onClick={() => onApply(undefined)}>Remove credit</button> : null}</div>
    {mailed ? <p className="sm:col-span-2" role="status">If credit for this event belongs to {mailed}, a code is on its way there. Enter it above within an hour.</p> : null}
    {error ? <p className="pb-field-error" role="alert">{error}</p> : null}
    {current ? <div className="pb-request-notice sm:col-span-2" role="status"><p><strong>{current.entitlement.name ?? "Appointment credit"}</strong></p><p>Remaining balance: {creditAmount(current.entitlement, current.entitlement.balance)} · Expires {new Date(current.entitlement.expiresAt).toLocaleDateString("en-US", { timeZone: "UTC" })} (UTC)</p><p>Credit applied: {formatMoney(current.discountCents, current.currency)} · Due now: {formatMoney(current.dueNowCents, current.currency)}</p><p>{current.dueNowCents ? "The remaining amount is paid on Stripe before your booking confirms." : "No additional payment is needed for this booking."} The balance is reserved only when you confirm.</p></div> : null}
  </fieldset>;
}

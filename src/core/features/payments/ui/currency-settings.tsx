import { useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Select, noticeClassName } from "../../../app/ui/primitives";
import { currencies, currencyCode, currencyName, type Currency } from "../../../shared/currency";
import type { CurrencyPreview } from "../currency-change";
import { CurrencyPreviewLists } from "./currency-preview";

/** PAY-001 in the Stripe settings: the one currency clients pay in. Choosing another shows what it touches; only the
 * button under that list changes anything. */
export function CurrencySettings({ currency, timezone, onChanged }: { currency: Currency; timezone: string; onChanged(currency: Currency): void }) {
  const [preview, setPreview] = useState<CurrencyPreview>();
  const [working, setWorking] = useState(false), [notice, setNotice] = useState(""), [error, setError] = useState("");
  async function look(to: string) {
    setNotice(""); setError(""); setPreview(undefined);
    if (to === currency) return;
    setWorking(true);
    try { const response = await api.api.app.payments.currency.$get({ query: { to } }); if (response.ok) setPreview(await response.json() as CurrencyPreview); else setError(await errorMessage(response)); }
    catch { setError("What this change touches could not be loaded. Choose the currency again."); }
    finally { setWorking(false); }
  }
  async function change({ to, fingerprint }: CurrencyPreview) {
    setWorking(true); setNotice(""); setError("");
    try {
      const response = await api.api.app.payments.currency.$put({ json: { currency: to, fingerprint } });
      if (!response.ok) { const message = await errorMessage(response); await look(to); setError(message); return; }
      setPreview(undefined); setNotice(`Clients now pay in ${currencyName(to)}.`); onChanged(to);
    } catch { setError("The result could not be received. Reload settings to check."); }
    finally { setWorking(false); }
  }
  const chosen = preview?.to ?? currency;
  return <section className="mt-5 grid gap-4 border-t border-line-soft pt-5" aria-label="Currency">
    <h3 className="text-[15px] font-bold text-ink">Currency</h3>
    <label className="grid gap-2 text-sm font-[650] text-ink">Clients pay in
      <Select value={chosen} disabled={working} onChange={event => void look(event.target.value)}>{currencies.map(code => <option key={code} value={code}>{currencyCode(code)} · {currencyName(code)}</option>)}</Select></label>
    <p className="text-sm leading-6 text-soft">One currency for every price, deposit, fee and package here. A currency without hundredths, such as JPY or KWD, is not offered.</p>
    {preview ? <div className="rounded-2xl bg-row p-4" data-currency-preview={preview.to}><CurrencyPreviewLists preview={preview} timezone={timezone} />
      <div className="mt-4 flex flex-wrap gap-3">{preview.blocks.length ? null : <Button type="button" disabled={working} onClick={() => void change(preview)}>{working ? "Changing…" : `Change to ${currencyCode(preview.to)}`}</Button>}<Button type="button" variant="secondary" disabled={working} onClick={() => { setPreview(undefined); setError(""); }}>Keep {currencyCode(currency)}</Button></div></div> : null}
    {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
    {notice ? <p role="status" className={noticeClassName("success")}>{notice}</p> : null}
  </section>;
}

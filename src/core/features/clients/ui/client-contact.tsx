import { useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";
import { Button, Input, noticeClassName } from "../../../app/ui/primitives";
import { hearsNothing, noAddress } from "../../../shared/no-address";
import type { ClientHistory } from "../types";

/** What Dial writes to this client: nothing without an address, and no reminders when they asked for none. */
export function ClientContact({ history, onChanged }: { history: ClientHistory; onChanged(): void }) {
  const hydrated = useHydrated(), unreachable = noAddress(history.email), wanted = !history.remindersOffAt;
  const [address, setAddress] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  async function run(change: () => Promise<{ ok: boolean; json(): Promise<unknown> }>) {
    setBusy(true); setNotice("");
    try {
      const response = await change();
      if (!response.ok) { setNotice(await errorMessage(response)); return; }
      onChanged();
    } catch { setNotice("The change could not be saved."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Mail from Dial" data-client-contact-ready={hydrated && !busy} className="min-w-0 border-t border-line-soft pt-6">
    <h2 className="text-xl font-bold">Mail from Dial</h2>
    {unreachable ? <>
      <p className={noticeClassName("warning", "mt-3")}>{hearsNothing}</p>
      <form className="mt-4 grid gap-3" onSubmit={event => { event.preventDefault(); void run(() => api.api.app.clients.address.$post({ json: { client: history.email, email: address } })); }}>
        <label className="grid gap-2 text-sm font-semibold">Email address they have given<Input disabled={!hydrated || busy} type="email" required maxLength={320} value={address} onChange={event => setAddress(event.target.value)} /></label>
        <p className="text-sm text-muted">They keep their bookings, notes and fields. Nothing is sent now, and visits already booked get no reminder.</p>
        <Button disabled={!hydrated || busy} type="submit" variant="secondary" className="justify-self-start">Save email address</Button>
      </form>
      <p className="mt-4 break-all text-sm text-muted">To merge or erase this client, use their reference in place of an address: {history.email}</p>
    </> : null}
    <label className="mt-4 flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 shrink-0" disabled={!hydrated || busy} checked={wanted} onChange={event => { const next = event.target.checked; void run(() => api.api.app.clients.reminders.$post({ json: { email: history.email, wanted: next } })); }} />Send this client reminders</label>
    <p className="text-sm text-muted">{unreachable ? "This counts from the day they give an address." : "Without reminders they still get every confirmation, change and cancellation. To stop their letters or all mail, use the stop list in Settings."}</p>
    {notice ? <p role="alert" className={noticeClassName("error", "mt-3")}>{notice}</p> : null}
  </section>;
}

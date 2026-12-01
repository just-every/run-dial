import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { format } from "./invitee-time";
import type { PickerSlot } from "./day-picker-model";

type EventParams = { handle: string; slug: string };
type Offer = { startAt: string; endAt: string; expiresAt: string };
const publicEvent = publicApi.api.public.book[":handle"][":slug"];

export function WaitlistSignup({ event, slot, timezone, refresh, onClose }: { event: EventParams; slot: PickerSlot; timezone: string; refresh: () => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [joined, setJoined] = useState(false);

  async function join(submit: FormEvent) {
    submit.preventDefault();
    setPending(true);
    setMessage("");
    try {
      const selection = await publicEvent["waitlist-selection"].$post({ param: event, json: { startAt: slot.startAt } });
      if (!selection.ok) {
        setMessage(await errorMessage(selection));
        if (selection.status === 409) refresh();
        return;
      }
      const { nonce } = await selection.json();
      const response = await publicEvent.waitlist.$post({ param: event, json: { startAt: slot.startAt, inviteeTimezone: timezone, email, nonce } });
      if (!response.ok) {
        setMessage(await errorMessage(response));
        if (response.status === 409) refresh();
        return;
      }
      setJoined(true);
    } catch { setMessage("The waitlist could not be checked. Please retry."); }
    finally { setPending(false); }
  }

  return <section className="pb-unavailable" aria-label="Session waitlist"><div>
    <h2>Waitlist for {format(slot.startAt, timezone)}</h2>
    {joined ? <p role="status">Waitlist request received. If a seat opens for you, we’ll email you a link to claim it.</p>
      : <form onSubmit={join}>
        <p>Join with the email you’ll use to book if a seat opens.</p>
        <label className="pb-field"><span>Email address</span><input ref={input} type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={320} required disabled={pending} /></label>
        <button className="pb-primary-button" type="submit" disabled={pending}>{pending ? "Joining…" : "Join waitlist"}</button>
        {message ? <p role="alert">{message}</p> : null}
      </form>}
    <button className="pb-quiet-button" type="button" disabled={pending} onClick={onClose}>{joined ? "Done" : "Choose another time"}</button>
  </div></section>;
}

export function WaitlistOffer({ event, token, timezone, onClaim, pending }: { event: EventParams; token: string; timezone: string; onClaim: (offer: Offer) => void; pending: boolean }) {
  const [offer, setOffer] = useState<Offer>();
  const [message, setMessage] = useState("");
  const { handle, slug } = event;
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const response = await publicEvent["waitlist-offer"].$post({ param: { handle, slug }, json: { offer: token } });
        if (!response.ok) {
          const error = await errorMessage(response);
          if (current) setMessage(error);
          return;
        }
        const received = await response.json() as Offer;
        if (current) setOffer(received);
      } catch { if (current) setMessage("The offer could not be checked. Reload this page to retry."); }
    })();
    return () => { current = false; };
  }, [handle, slug, token]);

  return <section className="pb-unavailable" aria-label="Waitlist offer"><div>
    <h1>Waitlist offer</h1>
    {offer ? <>
      <p>A seat is held for you on {format(offer.startAt, timezone)}. Finish booking by {format(offer.expiresAt, timezone)} using the email you joined with.</p>
      <button className="pb-primary-button" type="button" disabled={pending} onClick={() => onClaim(offer)}>{pending ? "Checking…" : "Claim this seat"}</button>
    </> : <p role="status">{message || "Checking your offer…"}</p>}
    <p><a className="pb-quiet-link" href={`/book/${handle}/${slug}`}>See all times</a></p>
  </div></section>;
}

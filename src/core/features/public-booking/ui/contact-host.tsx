import { useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { useHydrated } from "../../../app/use-hydrated";
import { format } from "./invitee-time";
import type { Confirmation } from "./types";

const earlier = ({ at, state }: NonNullable<Confirmation["hostMessage"]>, timezone: string) => ({
  sent: `You wrote to the host on ${format(at, timezone)}.`,
  waiting: `Your message of ${format(at, timezone)} is still on its way to the host.`,
  failed: `Your message of ${format(at, timezone)} may not have reached the host. Write again, or reach them another way.`,
})[state];

/** Always on the booking's own page: a client may write whether or not a time fits, a change is allowed or the visit is over. */
export function ContactHost({ token, last, timezone, opened }: { token: string; last?: Confirmation["hostMessage"]; timezone: string; opened: boolean }) {
  const hydrated = useHydrated();
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [working, setWorking] = useState(false), [sent, setSent] = useState(false), [notice, setNotice] = useState("");
  const attempt = useRef<{ idempotencyKey: string; message?: string } | undefined>(undefined);
  const posting = useRef(false);
  async function contact() {
    if (posting.current || sent) return;
    attempt.current ??= { idempotencyKey: crypto.randomUUID(), ...(message.trim() ? { message: message.trim() } : {}) };
    posting.current = true; setPending(true); setWorking(true); setNotice("");
    try {
      const response = await publicApi.api.public.manage[":token"]["contact-host"].$post({ param: { token }, json: attempt.current });
      if (!response.ok) { setNotice(await errorMessage(response)); return; }
      const receipt = await response.json() as { sent: boolean };
      if (receipt.sent !== true) { setNotice("Your message could not be confirmed. Retry to check the same message."); return; }
      setSent(true); setPending(false); attempt.current = undefined;
    } catch { setNotice("The result could not be received. Retry to send or retrieve the same message."); }
    finally { posting.current = false; setWorking(false); }
  }
  return <section className="pb-contact-host mt-5" aria-label="Contact the host"><h2>Contact the host</h2>
    {sent ? <p role="status">Your message is queued for the host. They can reply to your booking email address.</p> : <>
      {last ? <p>{earlier(last, timezone)}</p> : null}
      {!writing && !opened ? <button type="button" className="pb-secondary-button" disabled={!hydrated} onClick={() => setWriting(true)}>Write to the host</button>
        : <form onSubmit={event => { event.preventDefault(); void contact(); }}><p>Ask about this booking, or for a time that is not offered.</p><label className="pb-manage-reason">Message (optional)<textarea maxLength={1000} disabled={!hydrated || working || pending} value={message} onChange={event => setMessage(event.target.value)} /></label><button type="submit" className="pb-secondary-button" disabled={!hydrated || working}>{working ? "Sending…" : pending ? "Retry message" : "Contact the host"}</button>{notice ? <p role="status">{notice}</p> : null}</form>}
    </>}
  </section>;
}

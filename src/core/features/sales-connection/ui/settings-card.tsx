import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { errorMessage } from "../../../api/client";
import { SectionHeading } from "../../../app/ui/page-header";
import { Badge, Button, Card, Input, noticeClassName } from "../../../app/ui/primitives";

const statusSchema = z.union([
  z.object({ connected: z.literal(true), host: z.string(), connectedAt: z.string(), lastToldAt: z.string().nullable(), problem: z.enum(["unreachable", "refused"]).nullable(), problemSince: z.string().nullable(), refusedEvents: z.number() }),
  z.object({ connected: z.literal(false) }),
]);
type Status = z.infer<typeof statusSchema>;

async function request(init?: RequestInit): Promise<Status> {
  const response = await fetch("/api/app/sales-connection", { ...init, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(await errorMessage(response));
  return statusSchema.parse(await response.json());
}
const when = (value: string) => new Date(value).toLocaleString();

export function SalesConnectionCard() {
  const [status, setStatus] = useState<Status>();
  const [connection, setConnection] = useState("");
  const [recent, setRecent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { void request().then(setStatus).catch(() => setError("The connection could not be loaded. Reload Settings to try again.")); }, []);

  async function change(init: RequestInit) {
    setBusy(true); setError("");
    try { setStatus(await request({ ...init, headers: { "content-type": "application/json" } })); setConnection(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The change could not be saved. Reload Settings to check it."); }
    finally { setBusy(false); }
  }
  function connect(event: FormEvent) { event.preventDefault(); void change({ method: "PUT", body: JSON.stringify({ connection, recent }) }); }
  function disconnect() {
    if (window.confirm("Disconnect? Dial stops telling the other tool about calls. What it already knows stays there.")) void change({ method: "DELETE" });
  }

  const refused = status?.connected && status.problem === "refused";
  return <Card id="sales-connection" className="min-w-0 p-5 sm:p-6 xl:col-span-2">
    <SectionHeading title="The tool that keeps your deals" description="Connect Orbit once, and each call shows on its deal by itself." action={
      status?.connected ? <Badge tone={status.problem ? "danger" : "success"}>{status.problem ? "Needs attention" : "Connected"}</Badge> : undefined} />
    {error ? <p role="alert" className={noticeClassName("error", "mt-4")}>{error}</p> : null}
    {!status && !error ? <p role="status" className="mt-4 text-sm text-soft">Loading the connection…</p> : null}
    {status?.connected ? <div className="mt-4 grid gap-3 text-sm leading-6 text-soft">
      <p>Connected to <strong className="break-all text-ink">{status.host}</strong> since {when(status.connectedAt)}. {status.lastToldAt ? `Last told ${when(status.lastToldAt)}.` : "Nothing to tell yet."}</p>
      {status.problem === "unreachable" ? <p role="alert" className={noticeClassName("error")}>It has not answered since {when(status.problemSince!)}. Dial tries again every minute and then tells everything it missed, in order.</p> : null}
      {refused ? <p role="alert" className={noticeClassName("error")}>It has refused this connection since {when(status.problemSince!)}. It was removed or switched off there. Copy a new connection there and paste it below, or disconnect. Nothing is lost meanwhile.</p> : null}
      {status.refusedEvents ? <p>{status.refusedEvents} {status.refusedEvents === 1 ? "change was" : "changes were"} not accepted there. Compare your recent bookings with your deals.</p> : null}
    </div> : null}
    {/* Folded, the form is one keyboard stop on a long page. */}
    {status && (!status.connected || refused) ? <details className="mt-4" open={refused}><summary className="cursor-pointer text-sm font-semibold text-ink max-sm:min-h-11 max-sm:py-2.5">{refused ? "Connect again" : "Connect"}</summary>
      <form className="mt-4 grid gap-4" aria-label="Connect the tool that keeps your deals" onSubmit={connect}>
        <p className="text-sm leading-6 text-soft">In Orbit, open Settings › Capture › Website and app events, choose “Calls, offers and payments from another tool”, and copy the connection. Dial then tells it when a call is booked, moved, cancelled, held or missed, with its title and times, the person’s name and email address, a link for your team and the reason given for a cancellation. Nothing else is shared.</p>
        <label className="grid gap-2 text-sm font-semibold text-ink">Connection
          <Input type="password" autoComplete="off" required value={connection} placeholder="https://…#…" onChange={event => setConnection(event.target.value)} />
        </label>
        {!status.connected ? <label className="flex items-start gap-3 text-sm leading-6 text-ink">
          <input type="checkbox" className="mt-1 h-[18px] w-[18px] shrink-0 accent-ink" checked={recent} onChange={event => setRecent(event.target.checked)} />
          Also tell it about the last 30 days
        </label> : null}
        <div><Button type="submit" disabled={busy || !connection.trim()}>{busy ? "Connecting…" : "Connect"}</Button></div>
      </form>
    </details> : null}
    {status?.connected ? <Button type="button" variant="quiet" className="mt-4" disabled={busy} onClick={disconnect}>Disconnect</Button> : null}
  </Card>;
}

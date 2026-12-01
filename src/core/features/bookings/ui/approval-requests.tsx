import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { PageHeader } from "../../../app/ui/page-header";
import { Button, Card, Input, buttonClassName } from "../../../app/ui/primitives";
import { useHydrated } from "../../../app/use-hydrated";
import { formatUsd } from "../../../shared/event-price";
import type { BookingsService } from "../service";

type RequestRecord = Awaited<ReturnType<BookingsService["pendingApprovals"]>>[number];

export function ApprovalRequests({ requestId, onChanged }: { requestId?: string; onChanged?: () => Promise<void> }) {
  const [requests, setRequests] = useState<RequestRecord[]>();
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const hydrated = useHydrated();

  const load = useCallback(async () => {
    const routes = api.api.app["booking-approvals"];
    if (requestId !== undefined) {
      if (!/^[0-9A-Z]{26}$/.test(requestId)) {
        setRequests([]);
        return;
      }
      const response = await routes[":id"].$get({ param: { id: requestId } });
      if (response.ok) setRequests([await response.json()]);
      else if (response.status === 404) setRequests([]);
      else setNotice(await errorMessage(response));
      return;
    }
    const response = await routes.$get();
    if (response.ok) setRequests(await response.json());
    else setNotice(await errorMessage(response));
  }, [requestId]);

  function refresh() { void load().catch(() => setNotice("Approval requests could not be loaded.")); }
  useEffect(() => { void load().catch(() => setNotice("Approval requests could not be loaded.")); }, [load]);

  async function decide(id: string, decision: "approve" | "decline", reason: string) {
    setWorking(true);
    setNotice("");
    try {
      const response = await api.api.app["booking-approvals"][":id"].decision.$post({ param: { id }, json: { decision, reason: reason || undefined } });
      if (response.ok) {
        const result = await response.json() as { kind: string };
        setNotice(result.kind === "capture_pending" ? "Approval sent. Waiting for Stripe to confirm the capture before booking and calendar delivery."
          : result.kind === "void_pending" ? "Release requested. Waiting for Stripe before releasing the time and notifying the invitee."
          : decision === "approve" ? "Request approved. Confirmation and calendar delivery queued." : "Request declined. The time is released.");
      } else {
        setNotice(await errorMessage(response));
      }
      await load();
      await onChanged?.();
    } catch {
      setNotice("The decision could not be checked. Refresh the requests before trying again.");
    } finally {
      setWorking(false);
    }
  }

  const single = requestId !== undefined;
  if (!single && !requests?.length && !notice) return null;
  const refreshButton = <Button variant="secondary" type="button" disabled={!hydrated || working} onClick={refresh}>{single ? "Refresh request" : "Refresh requests"}</Button>;
  return <section aria-label={single ? "Booking approval request" : "Approval requests"} className="grid gap-4">
    {single
      ? <PageHeader title="Booking approval request" description="Review the requested time and decide whether to confirm it." actions={<><Link to="/app/bookings" className={buttonClassName("secondary")}>Back to Bookings</Link>{refreshButton}</>} />
      : <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">Requests awaiting approval</h2>{refreshButton}</div>}
    {notice ? <p role="status">{notice}</p> : null}
    {single && !notice && !requests ? <p role="status">Loading approval request…</p> : null}
    {single && requests?.length === 0 ? <p>Approval request not found.</p> : null}
    {requests?.map(request => <RequestCard key={request.id} request={request} disabled={!hydrated || working} decide={decide} />)}
  </section>;
}

function RequestCard({ request, disabled, decide }: {
  request: RequestRecord;
  disabled: boolean;
  decide: (id: string, decision: "approve" | "decline", reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const { payment, state } = request;
  return <Card className="grid gap-3 p-5">
    <h3 className="font-bold">{request.inviteeName}</h3>
    <p className="break-words text-sm">{request.inviteeEmail} · {request.eventTitle}</p>
    <p className="text-sm">Requested time: {new Date(request.startAt).toLocaleString()} – {new Date(request.endAt).toLocaleTimeString()}</p>
    {state === "pending" ? <>
      <p className="text-sm text-muted">Approval deadline: {new Date(request.expiresAt).toLocaleString()}</p>
      {payment ? <p className="text-sm"><PaymentStatus payment={payment} /></p> : null}
      <fieldset disabled={disabled || Boolean(payment && payment.state !== "authorized")} className="grid gap-3 border-0 p-0">
        <label className="grid gap-2 text-sm">Decision note (optional)<Input maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={() => void decide(request.id, "approve", reason)}>{payment?.mode === "payment" ? "Approve and capture" : "Approve request"}</Button>
          <Button variant="secondary" type="button" onClick={() => void decide(request.id, "decline", reason)}>Decline request</Button>
        </div>
      </fieldset>
    </> : <p className="text-sm">{state === "approved" ? "This request was approved." : state === "declined" ? "This request was declined." : "This request has expired."}</p>}
  </Card>;
}

function PaymentStatus({ payment }: { payment: NonNullable<RequestRecord["payment"]> }) {
  switch (payment.state) {
    case "setup_pending": return "Completing the saved-card consent with Stripe. No decision or charge is possible yet.";
    case "refund_pending": return "Waiting for Stripe to refund the captured payment.";
    case "capture_pending": return "Waiting for Stripe capture. The booking is not confirmed yet.";
    case "void_pending": return "Waiting for Stripe to release the authorization or detach the saved card.";
    default: return payment.mode === "setup" ? "Card saved with consent for the stated fees. Nothing charged before approval."
      : `${formatUsd(payment.amountCents)} authorized as a hold.${payment.saveCard ? " Card saved for the stated fees." : ""} Approval captures it; the booking confirms only after Stripe confirms capture.`;
  }
}

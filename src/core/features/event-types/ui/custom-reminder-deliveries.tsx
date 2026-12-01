import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "../../../app/ui/primitives";
import { operatorDateTime } from "../../../shared/operator-format";
import type { CustomReminderView } from "../../workflows";

const statusLabels = { sent: "Sent", skipped: "Skipped", failed: "Failed", retrying: "Retrying", scheduled: "Scheduled", processing: "Sending" };
const reasonLabels: Record<string, string> = {
  booking_cancelled: "The booking was cancelled.",
  superseded_occurrence: "The booking time changed or passed.",
  reschedule_requested: "The host released the booking time.",
  reminder_offset_elapsed: "The scheduled send time had already passed.",
  workflow_reminder_disabled: "The custom reminder was turned off.",
  workflow_authority_revoked: "The workflow no longer has permission to send.",
  restored_historical_command: "Restored from a backup.",
};

export function CustomReminderDeliveries({ deliveries, hostTimezone, refresh }: {
  deliveries: CustomReminderView["deliveries"]; hostTimezone: string; refresh(): Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  async function reload() {
    setBusy(true);
    setFeedback("");
    try { await refresh(); setFeedback("Delivery status refreshed."); }
    catch { setFeedback("Delivery status could not be refreshed."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Custom reminder deliveries" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Recent deliveries</h3>
      <Button type="button" variant="quiet" disabled={busy} onClick={() => void reload()}>Refresh delivery status</Button>
    </div>
    {feedback ? <p role="status" className="text-sm text-soft">{feedback}</p> : null}
    {deliveries.length ? <>
      <p className="text-sm text-soft">Times in {hostTimezone}</p>
      <ul className="grid gap-2 text-sm">{deliveries.map(delivery => <li key={delivery.id} className="rounded-lg border border-line p-3">
        <div className="flex flex-wrap justify-between gap-2">
          <Link to="/app/bookings/$id" params={{ id: delivery.bookingId }} className="underline">
            Booking on {operatorDateTime(delivery.startAt, hostTimezone)}
          </Link>
          <strong>{statusLabels[delivery.status]}</strong>
        </div>
        <p className="mt-1 text-soft">Scheduled for {operatorDateTime(delivery.scheduledAt, hostTimezone)}</p>
        {delivery.reason ? <p className="text-soft">{reasonLabels[delivery.reason] ?? delivery.reason.replaceAll("_", " ")}</p> : null}
      </li>)}</ul>
    </> : <p className="text-sm text-soft">No custom reminder deliveries yet.</p>}
  </section>;
}

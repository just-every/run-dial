import { useEffect, useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import { useDocumentData } from "../../../app/document-data";
import { useHydrated } from "../../../app/use-hydrated";
import { deviceTimezone } from "../../../shared/timezone-choices";
import type { BookingsService, InvitationAction } from "../../bookings";
import { formatRange } from "./invitee-time";
import { LockedBookingTime, useBrowserTimezone } from "./locked-timezone";
import { ManageCancel } from "./manage-cancel";
import { ManageReschedule } from "./manage-reschedule";
import { PublicFooter, PublicHeader, PublicTheme } from "./public-shell";
import { PublicRecoveryPage } from "./recovery-page";

type InvitationBooking = Extract<Awaited<ReturnType<BookingsService["getInvitationChange"]>>, { kind: "found" }>["details"];

export function InvitationActionPage({ action, token }: { action: InvitationAction; token: string }) {
  const booking = useDocumentData<InvitationBooking>();
  if (!booking) return <PublicRecoveryPage kind="manage" />;
  return <ActionStep key={`${action}:${token}`} action={action} token={token} booking={booking} />;
}

function ActionStep({ action, token, booking }: { action: InvitationAction; token: string; booking: InvitationBooking }) {
  const [timezone, setTimezone] = useState(booking.host.timezone);
  const [result, setResult] = useState("");
  const browserTimezone = useBrowserTimezone();
  const reschedule = action === "reschedule";
  useEffect(() => { setTimezone(deviceTimezone(booking.host.timezone)); }, [booking.host.timezone]);
  return <PublicTheme><PublicHeader /><main className="pb-recovery pb-manage"><section>
    <p className="pb-eyebrow">{reschedule ? "Reschedule booking" : "Cancel booking"}</p>
    <h1>{booking.event.eventTitle}</h1>
    {result ? <p role="status">{result}</p> : <>
      <p>With {booking.host.name}</p>
      {booking.lockedTimezone
        ? <LockedBookingTime startAt={booking.occurrence.startAt} endAt={booking.occurrence.endAt} timezone={booking.lockedTimezone} />
        : <p>{formatRange(booking.occurrence.startAt, booking.occurrence.endAt, timezone)} · {timezone}</p>}
      {reschedule
        ? <ManageReschedule invitation token={token} booking={booking} timezone={booking.lockedTimezone ? browserTimezone ?? "" : timezone} onTimezoneChange={setTimezone} onBooked={() => setResult("Your booking has been rescheduled.")} />
        : <InvitationCancel token={token} onResult={setResult} />}
    </>}
  </section></main><PublicFooter /></PublicTheme>;
}

function InvitationCancel({ token, onResult }: { token: string; onResult: (message: string) => void }) {
  const hydrated = useHydrated();
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function cancel(reason: string) {
    if (pending.current) return;
    pending.current = true;
    setWorking(true);
    setError("");
    try {
      const response = await publicApi.api.public.manage.calendar.cancel[":token"].$post({ param: { token }, json: { reason: reason || undefined } });
      if (response.ok) onResult("Your booking has been cancelled.");
      else setError(await errorMessage(response));
    } catch {
      setError("Cancellation could not be confirmed. Check your email for a cancellation confirmation, or try again.");
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  return <div aria-busy={working}>
    <ManageCancel invitation disabled={!hydrated || working} onConfirm={reason => void cancel(reason)} onKeep={() => onResult("Your booking was kept.")} />
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}

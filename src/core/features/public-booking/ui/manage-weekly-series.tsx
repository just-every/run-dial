import { useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import type { SeriesCancellationScope } from "../../recurring-bookings";
import { useBookingPresentation } from "./booking-preferences";
import { formatWeeklyRange } from "./invitee-time";
import type { Confirmation } from "./types";

export function ManageWeeklySeries({ token, series, timezone, lockedTimezone, disabled, onChanged, onBusy }: {
  token: string; series: NonNullable<Confirmation["series"]>; timezone: string; lockedTimezone?: string; disabled: boolean;
  onChanged(booking: Confirmation): void; onBusy(busy: boolean): void;
}) {
  const { preferences } = useBookingPresentation();
  const [option, setOption] = useState<{ position: number; scope: SeriesCancellationScope }>();
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const result = useRef<HTMLParagraphElement>(null);

  async function cancel() {
    if (!option || inFlight.current) return;
    inFlight.current = true;
    onBusy(true);
    setNotice("");
    try {
      const response = await publicApi.api.public.manage[":token"].series.cancel.$post({ param: { token }, json: option });
      if (!response.ok) { setNotice(await errorMessage(response)); return; }
      onChanged(await response.json() as Confirmation);
      setOption(undefined);
      setNotice(option.scope === "one" ? `Week ${option.position} was cancelled.` : `Week ${option.position} and all following occurrences were cancelled.`);
      result.current?.focus();
    } catch {
      setNotice("The result could not be received. Retry to check the same cancellation.");
    } finally {
      inFlight.current = false;
      onBusy(false);
    }
  }

  return <section className="mt-5" aria-label="Weekly series">
    <h2>Weekly series</h2>
    <ol className="grid gap-4">
      {series.members.map((member, index) => <li key={member.position}>
        <p><strong>Week {member.position}</strong> · {formatWeeklyRange(member, timezone, lockedTimezone, preferences)}{member.state === "cancelled" ? " · Cancelled" : ""}</p>
        {member.cancellationAllowed ? <div className="pb-request-actions">
          <button type="button" className="pb-secondary-button" disabled={disabled} aria-label={`Cancel only week ${member.position}`} onClick={() => setOption({ position: member.position, scope: "one" })}>Cancel this occurrence</button>
          {series.members.slice(index + 1).some(next => next.cancellationAllowed) && series.members.slice(index + 1).every(next => next.state === "cancelled" || next.cancellationAllowed) ?
            <button type="button" className="pb-secondary-button" disabled={disabled} aria-label={`Cancel week ${member.position} and following`} onClick={() => setOption({ position: member.position, scope: "following" })}>Cancel this and following</button> : null}
        </div> : null}
        {option?.position === member.position ? <div className="pb-request-notice">
          <p>{option.scope === "one" ? `Cancel only week ${member.position}?` : `Cancel week ${member.position} and all following occurrences?`}</p>
          <div className="pb-request-actions">
            <button type="button" className="pb-primary-button" disabled={disabled} onClick={() => void cancel()}>Confirm cancellation</button>
            <button type="button" className="pb-secondary-button" disabled={disabled} onClick={() => setOption(undefined)}>Keep bookings</button>
          </div>
        </div> : null}
      </li>)}
    </ol>
    <p ref={result} tabIndex={-1} role="status">{notice}</p>
  </section>;
}

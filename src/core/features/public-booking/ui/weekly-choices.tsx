import { useEffect, useRef, useState } from "react";
import { errorMessage, publicApi } from "../../../api/client";
import type { WeeklyOccurrence } from "../../recurring-bookings";
import { useBookingPresentation } from "./booking-preferences";
import { RequestOrder } from "./request-order";
import { formatWeeklyRange } from "./invitee-time";

export type WeeklyChoicesValue = { count: number; starts: string[] };

export function WeeklyChoices({ handle, slug, startAt, inviteeTimezone, lockedTimezone, count, onCount, disabled, onChange }: {
  handle: string; slug: string; startAt: string; inviteeTimezone: string; lockedTimezone?: string | null; count: string; disabled: boolean;
  onCount(count: string): void;
  onChange(value: WeeklyChoicesValue | undefined): void;
}) {
  const { preferences, t } = useBookingPresentation();
  const [occurrences, setOccurrences] = useState<WeeklyOccurrence[]>([]);
  const [starts, setStarts] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const checking = useRef(false);
  const reads = useRef(new RequestOrder());
  useEffect(() => { const order = reads.current; return () => order.invalidate(); }, []);
  const weeks = Number(count);

  function choose(values: string[]) {
    setStarts(values);
    onChange(values.every(Boolean) ? { count: weeks, starts: values } : undefined);
  }

  async function preview() {
    if (checking.current) return;
    const current = reads.current.begin();
    checking.current = true;
    setLoading(true);
    setNotice("");
    setOccurrences([]);
    onChange(undefined);
    try {
      const response = await publicApi.api.public.book[":handle"][":slug"]["recurring-preview"].$get({
        param: { handle, slug }, query: { startAt, inviteeTimezone, count },
      });
      if (!response.ok) { const message = await errorMessage(response); if (current()) setNotice(message); return; }
      const result = await response.json() as { occurrences: WeeklyOccurrence[] };
      if (!current()) return;
      setOccurrences(result.occurrences);
      choose(result.occurrences.map(occurrence => occurrence.available ? occurrence.proposed.startAt : ""));
    } catch {
      if (current()) setNotice("Weekly times could not be checked. Try again.");
    } finally {
      checking.current = false;
      if (current()) setLoading(false);
    }
  }

  return <fieldset className="pb-request-fields" disabled={disabled || loading} aria-busy={loading}>
    <legend>Weekly series</legend>
    <label><span className="pb-label-text">Number of weeks</span>
      <input type="number" min={2} max={24} step={1} value={count} onChange={event => {
        onCount(event.target.value);
        setOccurrences([]);
        setNotice("");
        onChange(undefined);
      }} />
    </label>
    <button type="button" className="pb-secondary-button" disabled={!Number.isInteger(weeks) || weeks < 2 || weeks > 24} onClick={() => void preview()}>
      {loading ? "Checking weekly times…" : "Check weekly times"}
    </button>
    {notice ? <p role="status">{notice}</p> : null}
    {occurrences.length ? <ol className="col-span-full grid gap-3" aria-label="Weekly times">
      {occurrences.map((occurrence, index) => <li key={occurrence.proposed.startAt}>
        <p><strong>Week {index + 1}</strong> · {formatWeeklyRange(occurrence.proposed, inviteeTimezone, lockedTimezone, preferences)}</p>
        {lockedTimezone && lockedTimezone !== inviteeTimezone ? <p>{t("Your browser time")}: {formatWeeklyRange(occurrence.proposed, inviteeTimezone, undefined, preferences)}</p> : null}
        {!occurrence.available && (occurrence.alternatives.length ? <label>
          <span className="pb-label-text">Alternate for week {index + 1}</span>
          <select value={starts[index] ?? ""} onChange={event => choose(starts.map((start, position) => position === index ? event.target.value : start))}>
            <option value="">Choose an alternate</option>
            {occurrence.alternatives.map(time => <option key={time.startAt} value={time.startAt}>{formatWeeklyRange(time, inviteeTimezone, lockedTimezone, preferences)}</option>)}
          </select>
        </label> : index === 0
          ? <p>This time is no longer available. Choose another starting time.</p>
          : <p>No alternate is available. Try fewer weeks or choose another starting time.</p>)}
      </li>)}
    </ol> : null}
  </fieldset>;
}

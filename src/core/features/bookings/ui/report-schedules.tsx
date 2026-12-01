import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../../api/client";
import { Button, Card, Select, noticeClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { operatorDay } from "../../../shared/operator-format";
import type { ReportCadence, ReportRecipient, ReportSchedule } from "../../reports/client";

type ScheduleList = { schedules: ReportSchedule[]; members: ReportRecipient[] };
const cadenceLabel: Record<ReportCadence, string> = { weekly: "Weekly", monthly: "Monthly" };

export function ReportSchedules({ eventTypeId, eventTypeTitle }: { eventTypeId?: string; eventTypeTitle?: string }) {
  const [data, setData] = useState<ScheduleList>();
  const [cadence, setCadence] = useState<ReportCadence>("weekly");
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api.api.app.reports.schedules.$get();
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json();
      setData(result);
      setSelected(previous => previous.filter(id => result.members.some(member => member.id === id)));
      setLoadError("");
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Could not load report schedules.");
    }
  }, []);
  useEffect(() => { if (expanded) void load(); }, [expanded, load]);

  async function changeSchedule(action: () => Promise<{ ok: boolean; json(): Promise<unknown> }>, success: string, afterSuccess?: () => void) {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await action();
      if (!response.ok) throw new Error(await errorMessage(response));
      setNotice(success);
      afterSuccess?.();
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not change the report schedule.");
    } finally { setWorking(false); }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void changeSchedule(() => api.api.app.reports.schedules.$post({
      json: { cadence, recipientIds: selected, ...(eventTypeId ? { eventTypeId } : {}) },
    }), "Report schedule created.", () => setSelected([]));
  }

  return <Card className="p-4 sm:p-5">
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold text-ink">Schedule email reports</summary>
      <div className="mt-4 grid gap-5">
        <p className="text-sm leading-6 text-soft">Weekly emails cover the previous Monday through Sunday. Monthly emails cover the previous calendar month. Both are sent when the next period begins in the host time zone.</p>
        {!data || loadError ? <WorkspaceLoadState error={loadError} label="Loading report schedules…" onRetry={load} /> : null}
        {data ? <>
          <form onSubmit={create}>
            <fieldset disabled={working} className="grid min-w-0 gap-4 border-0 p-0">
              <label className="grid max-w-xs gap-2 text-sm font-semibold">Frequency
                <Select value={cadence} onChange={event => setCadence(event.currentTarget.value === "monthly" ? "monthly" : "weekly")}>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </Select>
              </label>
              <p className="text-sm text-soft">Event type for this schedule: <strong>{eventTypeTitle ?? (eventTypeId ? "Selected event type" : "All event types")}</strong></p>
              <fieldset className="min-w-0">
                <legend className="mb-2 text-sm font-semibold">Recipients</legend>
                <div className="grid max-h-48 gap-1 overflow-y-auto">
                  {data.members.map(member => <label key={member.id} className="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" checked={selected.includes(member.id)} onChange={event => {
                      const checked = event.currentTarget.checked;
                      setSelected(current => checked ? [...current, member.id] : current.filter(id => id !== member.id));
                    }} />
                    <span className="min-w-0 break-words">{member.email}</span>
                  </label>)}
                </div>
              </fieldset>
              <div><Button type="submit" disabled={selected.length === 0}>Create schedule</Button></div>
            </fieldset>
          </form>
          {data.schedules.length > 0 ? <section aria-labelledby="saved-report-schedules">
            <h2 id="saved-report-schedules" className="font-semibold text-ink">Saved schedules</h2>
            <ul className="mt-2 divide-y divide-line-soft">
              {data.schedules.map(schedule => <li key={schedule.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{cadenceLabel[schedule.cadence]} · {schedule.eventTypeTitle ?? (schedule.eventTypeId ? "Deleted event type" : "All event types")}</p>
                  <p className="break-words text-soft">{schedule.recipients.map(recipient => recipient.email).join(", ") || "No active recipients"}</p>
                  <p className="text-soft">{schedule.disabledAt ? "Disabled" : `Next send ${operatorDay(schedule.nextOn)}`}</p>
                </div>
                {schedule.disabledAt ? null : <Button type="button" variant="secondary" disabled={working}
                  onClick={() => void changeSchedule(() => api.api.app.reports.schedules[":id"].disable.$post({
                    param: { id: schedule.id },
                  }), "Report schedule disabled.")}>Disable schedule</Button>}
              </li>)}
            </ul>
          </section> : null}
        </> : null}
        {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
        {notice ? <p role="status" className={noticeClassName("success")}>{notice}</p> : null}
      </div>
    </details>
  </Card>;
}

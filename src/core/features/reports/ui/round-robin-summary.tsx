import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { useRecordRead } from "../../../app/use-record-read";
import { Button, Card, noticeClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { operatorTimestamp } from "../../../shared/operator-format";
import type { FairnessDays } from "../fairness-contract";
import type { FairnessReport } from "../fairness";
import { CountedBookings } from "./round-robin-bookings";
import { RecordAssignment } from "./round-robin-record-assignment";

type Summary = NonNullable<Awaited<ReturnType<FairnessReport["summary"]>>>;
type Host = Summary["hosts"][number];
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });
const headings = ["Host", "Assigned", "Target share", "Target assignments", "Shortfall"];

export function FairnessSummary({ poolId, days, reportOnly }: { poolId: string; days: FairnessDays; reportOnly: boolean }) {
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Host>();
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const keepWindow = useRef<HTMLButtonElement>(null);
  const noticeElement = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (confirming) keepWindow.current?.focus(); }, [confirming]);
  useEffect(() => { if (notice) noticeElement.current?.focus(); }, [notice]);
  const read = useRecordRead<Summary>(`/api/app/reports/round-robin/${poolId}?days=${days}`, revision);
  const report = read.data;
  if (read.missing) return <p role="alert" className={noticeClassName("error")}>This reporting pool is no longer available.</p>;
  if (read.error || !report) return <WorkspaceLoadState error={read.error} label="Loading fairness report…" onRetry={async () => setRevision(revision + 1)} />;

  const refresh = () => { setSelected(undefined); setRevision(current => current + 1); };

  async function reset() {
    setResetting(true);
    setError("");
    try {
      const response = await api.api.app.reports["round-robin"][":poolId"].reset.$post({
        param: { poolId }, json: { previousResetId: report?.reset?.id ?? null },
      });
      if (!response.ok) {
        if (response.status === 409) { setConfirming(false); refresh(); }
        throw new Error(await errorMessage(response));
      }
      setConfirming(false);
      setNotice("Balancing window reset. Booking history was preserved.");
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The balancing window could not be reset.");
    } finally {
      setResetting(false);
    }
  }

  const from = report.reset && report.reset.at > report.from ? report.reset.at : report.from;
  return <>
    <Card className="min-w-0 p-5">
      <h2 className="text-lg font-bold">Assignment distribution</h2>
      <p className="mt-1 text-sm leading-6 text-soft">{report.definition}</p>
      <p className="mt-2 text-sm text-soft">{operatorTimestamp(from)} to {operatorTimestamp(report.asOf)} UTC · {decimal.format(report.total)} assignments</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm" aria-label="Round-robin assignment distribution">
          <thead><tr className="border-b border-line">{headings.map(label => <th className="px-2 py-3 font-semibold" scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{report.hosts.map(host => <tr className="border-b border-line" key={host.hostId}>
            <th scope="row" className="px-2 py-2 font-semibold">{host.name}</th>
            <td className="px-2 py-2">{host.assignedCount
              ? <Button variant="quiet" aria-label={`View ${host.assignedCount} counted bookings for ${host.name}`} aria-expanded={selected?.hostId === host.hostId}
                type="button" onClick={() => setSelected(selected?.hostId === host.hostId ? undefined : host)}>{decimal.format(host.assignedCount)}</Button>
              : "0"}</td>
            <td className="px-2 py-2">{percent.format(host.targetShare)}</td>
            <td className="px-2 py-2">{decimal.format(host.targetCount)}</td>
            <td className="px-2 py-2">{decimal.format(host.shortfall)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </Card>
    {selected ? <CountedBookings key={selected.hostId} host={selected} poolId={poolId} days={days} asOf={report.asOf} reportOnly={reportOnly} /> : null}
    <Card className="grid gap-3 p-5">
      <h2 className="text-lg font-bold">Balancing window</h2>
      {report.reset ? <p className="text-sm text-soft">Last reset {operatorTimestamp(report.reset.at)} UTC.</p> : null}
      {confirming ? <>
        <p className="text-sm text-soft">Start a fresh window for this pool? Existing booking records and assignment history will be kept.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" type="button" disabled={resetting || read.settled !== revision} onClick={() => void reset()}>{resetting ? "Resetting…" : "Confirm reset"}</Button>
          <Button ref={keepWindow} variant="secondary" type="button" disabled={resetting} onClick={() => setConfirming(false)}>Keep window</Button>
        </div>
      </> : <Button className="justify-self-start" variant="secondary" type="button" onClick={() => { setNotice(""); setConfirming(true); }}>Reset balancing window</Button>}
      {error ? <p role="alert" className={noticeClassName("error")}>{error}</p> : null}
      {notice ? <p ref={noticeElement} role="status" tabIndex={-1} className={noticeClassName("success")}>{notice}</p> : null}
    </Card>
    <RecordAssignment poolId={poolId} hosts={report.hosts} onRecorded={refresh} />
  </>;
}

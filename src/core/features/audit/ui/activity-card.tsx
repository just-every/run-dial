import { useState } from "react";
import { api, errorMessage } from "../../../api/client";
import { SectionHeading } from "../../../app/ui/page-header";
import { Button, Card, buttonClassName, noticeClassName } from "../../../app/ui/primitives";
import { useWorkspaceHeader, useWorkspaceRead } from "../../../app/workspace-reads";
import { activityCsvPath, activityLabels, activityPath, type ActivityEntry } from "../activity";

const pageSize = 50;
const subjectLabels = {
  workspace: "Workspace",
  event_type: "Event type",
  workflow: "Workflow",
  booking: "Booking (anonymized)",
  availability_request: "Availability request (anonymized)",
};

function actorName(entry: ActivityEntry) {
  if (entry.actorLabel) return entry.actorType === "api_credential" ? `${entry.actorLabel} (API credential)` : entry.actorLabel;
  if (!entry.actorId) return "Anonymized actor";
  const role = entry.actorType === "api_credential" ? "API credential" : entry.actorType === "agent" ? "Agent" : "Operator";
  return `${role} ${entry.actorId}`;
}

export function ActivityCard() {
  const initial = useWorkspaceRead<ActivityEntry[]>(activityPath);
  const initialTotal = useWorkspaceHeader(activityPath, "x-total-count");
  const [page, setPage] = useState({ entries: initial ?? [], total: Number(initialTotal ?? 0), offset: 0 });
  const [error, setError] = useState(initial ? "" : "Workspace activity could not be loaded.");
  const [loading, setLoading] = useState(false);

  async function readPage(offset: number) {
    setLoading(true);
    setError("");
    try {
      const response = await api.api.app.audit.activity.$get({ query: { limit: String(pageSize), offset: String(offset) } });
      if (!response.ok) { setError(await errorMessage(response)); return; }
      setPage({ entries: await response.json(), total: Number(response.headers.get("X-Total-Count")), offset });
    } catch {
      setError("Workspace activity could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  return <Card id="workspace-activity" className="min-w-0 p-5 sm:p-6 xl:col-span-2">
    <SectionHeading title="Workspace activity" icon="clock" description="Times are shown in UTC."
      action={<a className={buttonClassName("secondary")} href={activityCsvPath} download>Download CSV</a>} />
    {error ? <p role="alert" className={noticeClassName("error", "mt-4")}>{error}</p> : null}
    {page.entries.length ? <table className="mt-4 w-full table-fixed text-left text-sm">
      <caption className="sr-only">Workspace activity entries</caption>
      <thead className="border-b border-line text-soft"><tr>
        <th scope="col" className="py-2 pr-2">Action</th>
        <th scope="col" className="py-2 pr-2">Actor</th>
        <th scope="col" className="py-2">Time (UTC)</th>
      </tr></thead>
      <tbody>{page.entries.map(entry => <tr key={entry.id} className="border-b border-line-soft align-top">
        <td className="py-3 pr-2"><span className="font-semibold">{activityLabels[entry.action]}</span>
          <span className="mt-1 block break-all text-soft">
            {subjectLabels[entry.subjectKind]}{entry.subjectId ? ` · ${entry.subjectId}` : ""}
          </span>
        </td>
        <td className="break-words py-3 pr-2">{actorName(entry)}</td>
        <td className="py-3"><time dateTime={entry.happenedAt}>{entry.happenedAt.slice(0, 10)}{" "}{entry.happenedAt.slice(11, 19)}</time></td>
      </tr>)}</tbody>
    </table> : !error && !loading ? <p className="mt-4 text-sm text-soft">No activity yet.</p> : null}
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-sm text-soft">
        {loading ? "Loading activity…" : page.entries.length ? `${page.offset + 1}–${page.offset + page.entries.length} of ${page.total}` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        {page.total > pageSize ? <>
          <Button variant="secondary" type="button" disabled={loading || page.offset === 0} onClick={() => void readPage(page.offset - pageSize)}>Previous</Button>
          <Button variant="secondary" type="button" disabled={loading || page.offset + pageSize >= page.total} onClick={() => void readPage(page.offset + pageSize)}>Next</Button>
        </> : null}
        <Button variant="secondary" type="button" disabled={loading} onClick={() => void readPage(0)}>Refresh activity</Button>
      </div>
    </div>
  </Card>;
}

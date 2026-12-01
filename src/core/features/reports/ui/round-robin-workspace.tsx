import { useLoaderData, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { recordId } from "../../../app/record-id";
import { useRecordRead } from "../../../app/use-record-read";
import { EmptyState } from "../../../app/ui/empty-state";
import { PageHeader } from "../../../app/ui/page-header";
import { Card, PlainLink, Select, buttonClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { fairnessDays, fairnessDocumentPath, type FairnessDays } from "../fairness-contract";
import type { RoundRobinRepository } from "../../teams";
import { FairnessSummary } from "./round-robin-summary";
import { CountedBookingRecord } from "./round-robin-bookings";
import { RoundRobinPoolForm } from "./round-robin-pool-form";

const reportPath = "/api/app/reports/round-robin";

export function RoundRobinWorkspace() {
  const { reportOnly } = useLoaderData({ from: "/app" });
  const search = useRouterState({ select: state => state.location.searchStr });
  const params = new URLSearchParams(search);
  const bookingId = params.get("booking");
  const pool = params.get("pool") ?? undefined;
  const days = fairnessDays.find(days => String(days) === params.get("days")) ?? 30;
  if (bookingId !== null) return <CountedBookingRecord bookingId={recordId(bookingId)} pool={pool} days={days} />;
  return <RoundRobinReport reportOnly={reportOnly} poolId={pool} period={days} />;
}

function RoundRobinReport({ reportOnly, poolId, period }: { reportOnly: boolean; poolId?: string; period: FairnessDays }) {
  const [revision, setRevision] = useState(0);
  const navigate = useNavigate();
  const select = (pool: string | undefined, days: FairnessDays) =>
    void navigate({ to: fairnessDocumentPath, search: () => ({ pool, days }) });
  const [configure, setConfigure] = useState(false);
  const pools = useRecordRead<{ pools: Awaited<ReturnType<RoundRobinRepository["pools"]>> }>(reportPath, revision);
  const available = pools.data?.pools ?? [];
  const active = poolId === undefined ? available[0] : available.find(pool => pool.id === poolId);
  return <div className="grid gap-6">
    <PageHeader title="Round-robin fairness" description="Compare recorded assignments with each host’s weighted share."
      actions={!reportOnly ? <PlainLink to="/app/bookings" search={() => ({ view: "report" })} className={buttonClassName("secondary")}>Scheduling report</PlainLink> : undefined} />
    {pools.error || !pools.data ? <WorkspaceLoadState error={pools.error} label="Loading pools…" onRetry={async () => setRevision(revision + 1)} /> : null}
    {pools.data ? <Card className="grid items-end gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
      <label className="grid gap-2 text-sm font-semibold">Pool<Select value={active?.id ?? ""} onChange={event => select(event.currentTarget.value, period)} disabled={!available.length}>
        {!active ? <option value="">{available.length ? "Choose a pool" : "No pools"}</option> : null}
        {available.map(pool => <option key={pool.id} value={pool.id}>{pool.title}</option>)}
      </Select></label>
      <label className="grid gap-2 text-sm font-semibold">Period<Select value={period} onChange={event => select(active?.id ?? poolId, Number(event.currentTarget.value) as FairnessDays)}>
        {fairnessDays.map(days => <option key={days} value={days}>Last {days} days</option>)}
      </Select></label>
      <button className={buttonClassName("secondary")} aria-expanded={configure} type="button" onClick={() => setConfigure(!configure)}>
        {configure ? "Close pool setup" : "Add reporting pool"}
      </button>
    </Card> : null}
    {configure ? <RoundRobinPoolForm used={available.map(pool => pool.eventTypeId)} onCreated={id => { select(id, period); setConfigure(false); setRevision(revision + 1); }} /> : null}
    {active ? <FairnessSummary key={`${active.id}:${period}`} poolId={active.id} days={period} reportOnly={reportOnly} /> : null}
    {pools.data && poolId !== undefined && !active ? <p role="alert">The selected reporting pool is unavailable. Choose a pool to view its assignments.</p> : null}
    {pools.data && !available.length && !configure ? <EmptyState title="No reporting pools yet"
      description="Add a pool for an event type and its hosts, then record assignments under that pool." /> : null}
  </div>;
}

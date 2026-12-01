import { useLoaderData, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import { recordId } from "../../../app/record-id";
import { useRecordRead } from "../../../app/use-record-read";
import { EmptyState } from "../../../app/ui/empty-state";
import { PageHeader } from "../../../app/ui/page-header";
import { Card, PlainLink, Select, buttonClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { fairnessDays, type FairnessDays } from "../fairness-contract";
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
  const pool = recordId(params.get("pool") ?? undefined);
  const days = fairnessDays.find(days => String(days) === params.get("days")) ?? 30;
  if (bookingId !== null) return <CountedBookingRecord bookingId={recordId(bookingId)} pool={pool} days={days} />;
  return <RoundRobinReport reportOnly={reportOnly} initialPool={pool} initialDays={days} />;
}

function RoundRobinReport({ reportOnly, initialPool, initialDays }: { reportOnly: boolean; initialPool?: string; initialDays: FairnessDays }) {
  const [revision, setRevision] = useState(0);
  const [poolId, setPoolId] = useState(initialPool ?? "");
  const [period, setPeriod] = useState(initialDays);
  const [configure, setConfigure] = useState(false);
  const pools = useRecordRead<{ pools: Awaited<ReturnType<RoundRobinRepository["pools"]>> }>(reportPath, revision);
  const available = pools.data?.pools ?? [];
  const active = available.find(pool => pool.id === poolId) ?? available[0];
  return <div className="grid gap-6">
    <PageHeader title="Round-robin fairness" description="Compare recorded assignments with each host’s weighted share."
      actions={!reportOnly ? <PlainLink to="/app/bookings" search={() => ({ view: "report" })} className={buttonClassName("secondary")}>Scheduling report</PlainLink> : undefined} />
    {pools.error || !pools.data ? <WorkspaceLoadState error={pools.error} label="Loading pools…" onRetry={async () => setRevision(revision + 1)} /> : null}
    {pools.data ? <Card className="grid items-end gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
      <label className="grid gap-2 text-sm font-semibold">Pool<Select value={active?.id ?? ""} onChange={event => setPoolId(event.currentTarget.value)} disabled={!available.length}>
        {!available.length ? <option value="">No pools</option> : available.map(pool => <option key={pool.id} value={pool.id}>{pool.title}</option>)}
      </Select></label>
      <label className="grid gap-2 text-sm font-semibold">Period<Select value={period} onChange={event => setPeriod(Number(event.currentTarget.value) as FairnessDays)}>
        {fairnessDays.map(days => <option key={days} value={days}>Last {days} days</option>)}
      </Select></label>
      <button className={buttonClassName("secondary")} aria-expanded={configure} type="button" onClick={() => setConfigure(!configure)}>
        {configure ? "Close pool setup" : "Add reporting pool"}
      </button>
    </Card> : null}
    {configure ? <RoundRobinPoolForm used={available.map(pool => pool.eventTypeId)} onCreated={id => { setPoolId(id); setConfigure(false); setRevision(revision + 1); }} /> : null}
    {active ? <FairnessSummary key={`${active.id}:${period}`} poolId={active.id} days={period} reportOnly={reportOnly} /> : null}
    {pools.data && !active && !configure ? <EmptyState title="No reporting pools yet"
      description="Add a pool for an event type and its hosts, then record assignments under that pool." /> : null}
  </div>;
}

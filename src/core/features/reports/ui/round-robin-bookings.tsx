import { useState } from "react";
import { useRecordRead } from "../../../app/use-record-read";
import { EmptyState } from "../../../app/ui/empty-state";
import { PageHeader } from "../../../app/ui/page-header";
import { Badge, Button, Card, PlainLink, buttonClassName, textLinkClassName } from "../../../app/ui/primitives";
import { WorkspaceLoadState } from "../../../app/ui/route-load-error";
import { operatorTimestamp } from "../../../shared/operator-format";
import type { RoundRobinRepository } from "../../teams";
import { fairnessDocumentPath, type FairnessDays } from "../fairness-contract";

type Booking = NonNullable<Awaited<ReturnType<RoundRobinRepository["booking"]>>>;
const pageSize = 25;

function bookingTime(booking: Booking) {
  return booking.startAt ? `${operatorTimestamp(booking.startAt, booking.timezone)} · ${booking.timezone}` : "Start time unavailable";
}

export function CountedBookings({ poolId, days, asOf, host, reportOnly }: { poolId: string; days: FairnessDays; asOf: string;
  host: { hostId: string; name: string; assignedCount: number }; reportOnly: boolean }) {
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const query = new URLSearchParams({ days: String(days), asOf, offset: String(offset), limit: String(pageSize) });
  const read = useRecordRead<{ bookings: Booking[] }>(`/api/app/reports/round-robin/${poolId}/hosts/${host.hostId}/bookings?${query}`, revision);
  return <Card className="grid gap-3 p-5">
    <h2 className="text-lg font-bold">Counted bookings for {host.name}</h2>
    {read.error || !read.data ? <WorkspaceLoadState error={read.error} label="Loading counted bookings…" onRetry={async () => setRevision(revision + 1)} /> : null}
    {read.data?.bookings.length === 0 ? <p className="text-sm text-soft">No counted bookings on this page.</p> : null}
    {read.data?.bookings.length ? <ul className="divide-y divide-line">
      {read.data.bookings.map(booking => <li key={booking.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        {reportOnly || !booking.startAt ? <PlainLink className={textLinkClassName} to={fairnessDocumentPath} search={() => ({ booking: booking.id, pool: poolId, days })}>{booking.inviteeName}</PlainLink>
          : <PlainLink className={textLinkClassName} to="/app/bookings/$id" params={{ id: booking.id }}>{booking.inviteeName}</PlainLink>}
        <p className="text-sm text-soft">{bookingTime(booking)}</p>
        <Badge>{booking.state}</Badge>
      </li>)}
    </ul> : null}
    {host.assignedCount > pageSize ? <div className="flex flex-wrap gap-2">
      <Button variant="secondary" type="button" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)}>Previous</Button>
      <Button variant="secondary" type="button" disabled={offset + pageSize >= host.assignedCount} onClick={() => setOffset(offset + pageSize)}>Next</Button>
    </div> : null}
  </Card>;
}

export function CountedBookingRecord({ bookingId, pool, days }: { bookingId?: string; pool?: string; days: FairnessDays }) {
  const [revision, setRevision] = useState(0);
  const read = useRecordRead<Booking>(bookingId && `/api/app/reports/round-robin/bookings/${bookingId}`, revision);
  const booking = read.data;
  return <div className="grid gap-5">
    <PageHeader title={booking?.inviteeName ?? "Counted booking"} description="Booking counted in round-robin assignment history."
      actions={<PlainLink to={fairnessDocumentPath} search={() => ({ pool, days })} className={buttonClassName("secondary")}>Back to fairness report</PlainLink>} />
    {!bookingId || read.missing ? <EmptyState title="Counted booking unavailable" description="This booking has no recorded assignment or was removed." />
      : read.error || !booking ? <WorkspaceLoadState error={read.error} label="Loading the booking…" onRetry={async () => setRevision(revision + 1)} />
        : <Card className="grid gap-2 p-5">
          <h2 className="font-bold">{booking.eventTitle}</h2>
          <p><Badge>{booking.state}</Badge></p>
          <p className="text-sm">{bookingTime(booking)}</p>
          <p className="text-sm">Assigned {operatorTimestamp(booking.assignedAt)} UTC</p>
        </Card>}
  </div>;
}

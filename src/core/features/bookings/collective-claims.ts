import { createId } from "../../shared/ids";
import { collectiveEventSupported, type CollectiveAssignment } from "../teams";

type Placement = {
  eventId: string;
  hostTimezone: string;
  collective?: CollectiveAssignment;
  occupiedStartAt: string;
  occupiedEndAt: string;
  excludedBookingId?: string;
};

/** A read can suggest hosts, but only the write transaction may claim them. */
export function collectiveClaimPredicate(input: Placement) {
  const bookingId = input.excludedBookingId ?? null;
  if (!input.collective) return {
    sql: `NOT EXISTS (SELECT 1 FROM collective_events WHERE id = ?)
      AND NOT EXISTS (SELECT 1 FROM collective_booking_hosts WHERE booking_id = ?)`,
    params: [input.eventId, bookingId],
  };
  const { hosts, revision, eventUpdatedAt } = input.collective;
  return {
    sql: `EXISTS (
      SELECT 1 FROM collective_events configuration JOIN event_types event ON event.id = configuration.id
      WHERE event.id = ? AND event.updated_at = ? AND configuration.revision = ?
        AND event.status = 'published' AND ${collectiveEventSupported}
        AND EXISTS (SELECT 1 FROM host_profiles WHERE singleton_key = 'default' AND timezone = ?)
    ) AND NOT EXISTS (
      SELECT 1 FROM json_each(?) selected LEFT JOIN collective_hosts host ON host.id = json_extract(selected.value, '$.id')
      WHERE host.id IS NULL OR host.revision <> json_extract(selected.value, '$.revision')
        OR EXISTS (
          SELECT 1 FROM collective_booking_hosts assigned
          JOIN bookings existing ON existing.id = assigned.booking_id
          JOIN booking_occurrences occurrence ON occurrence.id = existing.current_occurrence_id
          WHERE assigned.host_id = host.id AND existing.id IS NOT ?
            AND existing.state IN ('confirmed', 'rescheduled') AND occurrence.is_current = 1 AND occurrence.blocks_time = 1
            AND occurrence.occupied_start_at < ? AND occurrence.occupied_end_at > ?
        )
    )`,
    params: [input.eventId, eventUpdatedAt, revision, input.hostTimezone, JSON.stringify(hosts), bookingId, input.occupiedEndAt, input.occupiedStartAt],
  };
}

export function collectiveHostStatements(db: D1Database, bookingId: string, assignment: CollectiveAssignment | undefined, now: string) {
  return (assignment?.hosts ?? []).map(host =>
    db.prepare(`INSERT INTO collective_booking_hosts (id, booking_id, host_id, created_at, updated_at)
      SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?)`)
      .bind(createId(), bookingId, host.id, now, now, bookingId),
  );
}

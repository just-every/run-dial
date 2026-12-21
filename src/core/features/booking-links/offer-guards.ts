import { approvalHoldPredicate, BookingLimits, hostDateForInstant } from "../availability";
import type { EventTypeRecord } from "../event-types";
import { groupClaimPredicate, slotLedgerPredicate } from "../group-events";
import { paymentHoldPredicate } from "../payments";
import { offeredHoldPredicate, type OfferedSlot } from "./holds";
import { offerableEvent, type OfferAuthority, type OfferGuard } from "./prospect";

export function eventGuard(event: EventTypeRecord, authority: Pick<OfferAuthority, "host" | "admission">): OfferGuard {
  const { host, admission } = authority;
  const group = groupClaimPredicate(event.id, event.groupCapacity);
  return {
    sql: `EXISTS (SELECT 1 FROM event_types e JOIN host_profiles p ON p.singleton_key='default'
      WHERE e.id=? AND e.updated_at=? AND p.id=? AND p.updated_at=? AND ${offerableEvent})
      AND ${group.sql} AND ${admission.sql}`,
    params: [event.id, event.updatedAt, host.id, host.updatedAt, ...group.params, ...admission.params],
  };
}

/** Creation competes with every hold. A fresh handoff can use its own hold. */
export async function slotGuard(db: D1Database, event: EventTypeRecord, zone: string, slot: OfferedSlot, exceptLinkId?: string): Promise<OfferGuard> {
  const { startAt, endAt, occupiedStartAt, occupiedEndAt } = slot;
  const predicates = [
    slotLedgerPredicate({ eventId: event.id, ...slot }),
    offeredHoldPredicate(occupiedStartAt, occupiedEndAt, exceptLinkId),
    paymentHoldPredicate(occupiedStartAt, occupiedEndAt),
    approvalHoldPredicate(occupiedStartAt, occupiedEndAt),
    await new BookingLimits(db).predicate(event.id, zone, startAt, endAt),
    { sql: `unixepoch(?) >= unixepoch('now') + ? * 60`, params: [startAt, event.minimumNoticeMinutes] },
  ];
  if (event.hostDayBookingLimit !== null) predicates.push({
    sql: `(SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id
      WHERE o.is_current=1 AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled') AND o.host_date=?) < ?`,
    params: [hostDateForInstant(startAt, zone), event.hostDayBookingLimit],
  });
  return { sql: predicates.map(p => `(${p.sql})`).join(" AND "), params: predicates.flatMap(p => p.params) };
}

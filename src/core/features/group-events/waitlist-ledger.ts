import type { Placement } from "./slot-ledger";

export type WaitlistPriority = "waiting" | "offered" | "claiming";

export function waitlistSeatPredicate(input: Placement, priority: WaitlistPriority) {
  const exact = "w.event_type_id=? AND w.start_at=? AND w.end_at=? AND w.occupied_start_at=? AND w.occupied_end_at=?";
  const slot = [input.eventId, input.startAt, input.endAt, input.occupiedStartAt, input.occupiedEndAt];
  const competing = priority === "claiming" ? "0" : priority === "offered" ? "w.state='offered'" : "1";
  return {
    // An offer claimant bypasses the queue at its own placement. Its authority and
    // the actual seats are still checked in the same write as booking creation.
    overlaps: `NOT EXISTS (SELECT 1 FROM active_group_waitlist w
      WHERE w.state='offered' AND w.occupied_start_at<? AND w.occupied_end_at>? AND NOT (${exact}))`,
    overlapParams: [input.occupiedEndAt, input.occupiedStartAt, ...slot],
    seats: `(SELECT count(*) FROM active_group_waitlist w WHERE ${exact} AND ${competing})`,
    seatParams: slot,
  };
}

export function waitlistOfferAdmission(entryId: string, eventId: string, startAt: string, endAt: string, email: string) {
  return {
    sql: `EXISTS (SELECT 1 FROM active_group_waitlist w WHERE w.id=? AND w.event_type_id=?
      AND w.start_at=? AND w.end_at=? AND w.email=? AND w.state='offered')`,
    params: [entryId, eventId, startAt, endAt, email],
  };
}

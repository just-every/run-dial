import { eventHostSql } from "../../shared/scheduling-host";
const activeOffer = `l.consumed_at IS NULL AND l.revoked_at IS NULL
  AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND l.hold_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

/** The same durable hold predicate protects every atomic booking write. */
export function offeredHoldPredicate(startAt: string, endAt: string, exceptLinkId?: string, hostId?: string | null) {
  return { sql: `NOT EXISTS (SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id, json_each(l.offered_slots_json) s
    WHERE ${eventHostSql('l.event_type_id')} IS ? AND ${activeOffer}
      AND json_extract(s.value,'$.occupiedStartAt')<? AND json_extract(s.value,'$.occupiedEndAt')>?
      AND (? IS NULL OR l.id<>?))`, params: [hostId ?? null, endAt,startAt,exceptLinkId ?? null,exceptLinkId ?? null] };
}
export type OfferedSlot = { startAt: string; endAt: string; occupiedStartAt: string; occupiedEndAt: string; outsidePublishedHours?: boolean };
export type RequestOfferSlot = OfferedSlot & { outsidePublishedHours: boolean };

/** Bind the candidate slots once to stay within D1's parameter limit. */
export function offeredTimeGuard(eventId: string, offeredSlots: string) {
  return {
    sql: `NOT EXISTS (
      SELECT 1 FROM event_types candidate, json_each(?) slot
      WHERE candidate.id=? AND (
        EXISTS (
          SELECT 1 FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id
          WHERE b.calendar_free_host_id IS candidate.calendar_free_host_id
            AND o.is_current=1 AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled')
            AND o.occupied_start_at<json_extract(slot.value,'$.occupiedEndAt')
            AND o.occupied_end_at>json_extract(slot.value,'$.occupiedStartAt')
        ) OR EXISTS (
          SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id, json_each(l.offered_slots_json) hold
          WHERE ${eventHostSql('l.event_type_id')} IS candidate.calendar_free_host_id AND ${activeOffer}
            AND json_extract(hold.value,'$.occupiedStartAt')<json_extract(slot.value,'$.occupiedEndAt')
            AND json_extract(hold.value,'$.occupiedEndAt')>json_extract(slot.value,'$.occupiedStartAt')
        ) OR EXISTS (
          SELECT 1 FROM active_group_waitlist w
          WHERE ${eventHostSql('w.event_type_id')} IS candidate.calendar_free_host_id AND w.state='offered'
            AND w.occupied_start_at<json_extract(slot.value,'$.occupiedEndAt')
            AND w.occupied_end_at>json_extract(slot.value,'$.occupiedStartAt')
        )
      )
    )`,
    params: [offeredSlots, eventId],
  };
}

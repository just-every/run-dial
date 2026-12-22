import { calendarOf, personOfEvent, type CalendarOf } from "../../shared/people-sql";

/** An offer link (`l`) still keeping its times. */
export const liveOffer = `l.consumed_at IS NULL AND l.revoked_at IS NULL
      AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND l.hold_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')`;

/** The same durable hold predicate protects every atomic booking write. */
export function offeredHoldPredicate(of: CalendarOf, startAt: string, endAt: string, exceptLinkId?: string) {
  const calendar = calendarOf(of);
  return { sql: `NOT EXISTS (SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id, json_each(l.offered_slots_json) s
    WHERE ${liveOffer}
      AND json_extract(s.value,'$.occupiedStartAt')<? AND json_extract(s.value,'$.occupiedEndAt')>?
      AND (? IS NULL OR l.id<>?) AND ${personOfEvent("l.event_type_id")} IS ${calendar.sql})`, params: [endAt,startAt,exceptLinkId ?? null,exceptLinkId ?? null,calendar.param] };
}
export type OfferedSlot = { startAt: string; endAt: string; occupiedStartAt: string; occupiedEndAt: string };

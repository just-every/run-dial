import { createId } from "../../shared/ids";
import { personOfBooking } from "../../shared/people-sql";
import { approvalHoldPredicate, hostDateForInstant } from "../availability";
import { paymentHoldPredicate } from "../payments";
import type { BookingRecord } from "./types";

/** Give an imported booking the time its old scheduler already moved it to. That scheduler told the
 * invitee, so nothing is written to them here, and booking limits do not apply to what already happened.
 * Dial must never have written to the invitee itself: an ordinary reschedule then owns the change. */
export async function moveToSourceTime(db: D1Database, booking: BookingRecord, to: { startAt: string; endAt: string }, actor: readonly string[], reason: string, now: string) {
  const { occurrence } = booking, id = createId();
  // Keep the time held before and after, which the import took from the source.
  const occupiedStart = new Date(Date.parse(to.startAt) - (Date.parse(occurrence.startAt) - Date.parse(occurrence.occupiedStartAt))).toISOString();
  const occupiedEnd = new Date(Date.parse(to.endAt) + (Date.parse(occurrence.occupiedEndAt) - Date.parse(occurrence.endAt))).toISOString();
  const calendar = { bookingId: booking.id };
  const paid = paymentHoldPredicate(calendar, to.startAt, to.endAt), approval = approvalHoldPredicate(calendar, to.startAt, to.endAt);
  const won = "EXISTS (SELECT 1 FROM booking_occurrences WHERE id=? AND booking_id=?)";
  const results = await db.batch([
    db.prepare(`INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at, occupied_end_at, host_date, state, is_current, created_at)
      SELECT ?, b.id, o.sequence+1, ?, ?, ?, ?, ?, 'current', 0, ? FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
      WHERE b.id=? AND o.id=? AND o.is_current=1 AND b.imported=1 AND b.state IN ('confirmed','rescheduled') AND b.calendar_provider_event_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM delivery_outbox WHERE booking_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM booking_occurrences other JOIN bookings held ON held.id=other.booking_id
          WHERE other.is_current=1 AND other.blocks_time=1 AND held.state IN ('confirmed','rescheduled') AND held.id<>b.id AND other.start_at<? AND other.end_at>?
          AND ${personOfBooking("held.id")} IS ${personOfBooking("b.id")})
        AND ${paid.sql} AND ${approval.sql}`)
      .bind(id, to.startAt, to.endAt, occupiedStart, occupiedEnd, hostDateForInstant(to.startAt, booking.hostTimezone), now, booking.id, occurrence.id, to.endAt, to.startAt, ...paid.params, ...approval.params),
    db.prepare(`UPDATE booking_occurrences SET state='rescheduled', is_current=0, replaced_by_occurrence_id=?, closed_at=? WHERE id=? AND is_current=1 AND ${won}`).bind(id, now, occurrence.id, id, booking.id),
    db.prepare(`UPDATE booking_occurrences SET is_current=1 WHERE id=? AND EXISTS (SELECT 1 FROM booking_occurrences WHERE id=? AND is_current=0)`).bind(id, occurrence.id),
    db.prepare(`UPDATE bookings SET state='rescheduled', current_occurrence_id=?, duration_minutes=?, updated_at=? WHERE id=? AND ${won}`)
      .bind(id, Math.round((Date.parse(to.endAt) - Date.parse(to.startAt)) / 60_000), now, booking.id, id, booking.id),
    db.prepare(`INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, actor_id, previous_start_at, new_start_at, reason, created_at) SELECT ?, ?, ?, 'rescheduled', ?, ?, ?, ?, ?, ? WHERE ${won}`)
      .bind(createId(), booking.id, id, ...actor, occurrence.startAt, to.startAt, reason, now, id, booking.id),
    db.prepare(`UPDATE booking_manage_tokens SET expires_at=?, updated_at=? WHERE booking_id=? AND rotated_at IS NULL AND invalidated_at IS NULL AND ${won}`)
      .bind(new Date(Date.parse(to.startAt) + 90 * 86_400_000).toISOString(), now, booking.id, id, booking.id),
  ]);
  return results[0].meta.changes === 1;
}

import { inviteeChangePolicyPredicate } from "../event-types";
import { weeklyEventRestrictions } from "../recurring-bookings";
import type { SeriesMember } from "../recurring-bookings";
import { createId } from "../../shared/ids";
import { nonceAdmission } from "./claim-guard";
import type { BookingClaim, BookingRecord } from "./types";

export function seriesAdmission(claim: BookingClaim, handle: string, closureRevision: string | null) {
  const nonce = nonceAdmission(claim.nonceId, claim.nonceHash, claim.now);
  const restrictions = weeklyEventRestrictions(claim.event.id);
  return {
    sql: `${nonce.sql} AND ${restrictions.sql}
      AND EXISTS (SELECT 1 FROM event_types WHERE id=? AND status='published' AND updated_at=?)
      AND EXISTS (SELECT 1 FROM host_profiles WHERE handle=? AND timezone=?)
      AND (SELECT updated_at FROM availability_schedules WHERE is_default=1) IS ?`,
    params: [...nonce.params, ...restrictions.params, claim.event.id, claim.event.updatedAt, handle, claim.hostTimezone, closureRevision],
  };
}

export function seriesMembershipStatement(db: D1Database, claims: BookingClaim[]) {
  // A rejected claim inserts no booking. The NOT NULL member key then rejects
  // this statement, rolling back every earlier claim and its outbox writes.
  return db.prepare(`INSERT INTO booking_series_members (booking_id, series_id, position, created_at, updated_at)
    SELECT b.id, ?, requested.key + 1, ?, ? FROM json_each(?) requested
    LEFT JOIN bookings b ON b.id=requested.value`)
    .bind(createId(), claims[0].now, claims[0].now, JSON.stringify(claims.map(claim => claim.bookingId)));
}

export async function seriesMembers(db: D1Database, bookingId: string, now: string) {
  const policy = inviteeChangePolicyPredicate({ bookingId: { sql: "member.booking_id" }, action: "cancel", now });
  const { results } = await db.prepare(`SELECT member.booking_id AS bookingId, member.position,
      occurrence.start_at AS startAt, occurrence.end_at AS endAt, b.state, ${policy.sql} AS cancellationAllowed
    FROM booking_series_members root JOIN booking_series_members member USING (series_id)
    JOIN bookings origin ON origin.id=root.booking_id
    JOIN bookings b ON b.id=member.booking_id
    JOIN booking_occurrences occurrence ON occurrence.id=b.current_occurrence_id
    WHERE root.booking_id=? AND b.event_type_id IS origin.event_type_id AND b.invitee_email=origin.invitee_email
    ORDER BY member.position`)
    .bind(...policy.params, bookingId).all<Omit<SeriesMember, "cancellationAllowed"> & { bookingId: string; cancellationAllowed: number }>();
  return results.map(row => ({ ...row, cancellationAllowed: row.state !== "cancelled" && Boolean(row.cancellationAllowed) }));
}

export function seriesCancellationAdmission(input: { bookingId: string; tokenHash: string; now: string; members: Array<{ booking: BookingRecord }> }) {
  const policy = inviteeChangePolicyPredicate({ bookingId: { sql: "member.booking_id" }, action: "cancel", now: input.now });
  // If any requested member is blocked under current policy, it remains active
  // throughout the batch, so none of the other members can be cancelled either.
  return {
    sql: `EXISTS (SELECT 1 FROM booking_manage_tokens WHERE booking_id=? AND token_hash=? AND expires_at>? AND rotated_at IS NULL AND invalidated_at IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) requested
        JOIN booking_series_members member ON member.booking_id=requested.value
        JOIN bookings candidate ON candidate.id=member.booking_id
        WHERE candidate.state<>'cancelled' AND NOT ${policy.sql}
      )`,
    params: [input.bookingId, input.tokenHash, input.now, JSON.stringify(input.members.map(({ booking }) => booking.id)), ...policy.params],
  };
}

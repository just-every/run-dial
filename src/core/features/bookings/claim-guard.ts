import { collectiveClaimPredicate } from "./collective-claims";
import { groupClaimPredicate, slotLedgerPredicate } from "../group-events";
import { offeredHoldPredicate } from "../booking-links";
import { BookingLimits, approvalHoldPredicate } from "../availability";
import { blockedAddressSql, blockedAddressValues } from "../public-abuse";
import { paymentHoldPredicate } from "../payments";
import type { BookingClaim } from "./types";

type Admission = { sql: string; params: unknown[] };
type GuardInput = Pick<BookingClaim, "event" | "hostTimezone" | "selection" | "invitee" | "occupiedStartAt" | "occupiedEndAt" | "hostDate" | "collective">;

/** The single atomic slot check (BOOK-002) shared by a free confirmation, a payment hold and a paid
 * conversion: no blocked address, an admitting capability, no overlapping booking or active payment hold,
 * the host-day cap, offered-time holds and booking limits. */
export async function slotClaimGuard(binding: D1Database, input: GuardInput, admission: Admission, linkId?: string | null, exceptHoldId?: string, exceptApprovalId?: string) {
  const placement = await placementGuard(binding, {
    eventId: input.event.id, capacity: input.event.groupCapacity, collective: input.collective,
    hostDayBookingLimit: input.event.hostDayBookingLimit,
    hostTimezone: input.hostTimezone, hostDate: input.hostDate, selection: input.selection,
    inviteeEmail: input.invitee.email, occupiedStartAt: input.occupiedStartAt, occupiedEndAt: input.occupiedEndAt,
    linkId: linkId ?? undefined, exceptHoldId, exceptApprovalId,
  });
  return {
    sql: `NOT ${blockedAddressSql} AND ${admission.sql} AND ${placement.sql}`,
    params: [...blockedAddressValues(input.invitee.email), ...admission.params, ...placement.params],
  };
}

type PlacementInput = Pick<GuardInput, "hostTimezone" | "selection" | "occupiedStartAt" | "occupiedEndAt" | "hostDate" | "collective"> & {
  eventId: string;
  capacity?: number | null;
  hostDayBookingLimit?: number | null;
  inviteeEmail: string;
  excludedBookingId?: string;
  linkId?: string;
  exceptHoldId?: string;
  exceptApprovalId?: string;
};

export async function placementGuard(binding: D1Database, input: PlacementInput): Promise<Admission> {
  const { eventId, hostTimezone, hostDate, selection, occupiedStartAt, occupiedEndAt, excludedBookingId } = input;
  const limits = await new BookingLimits(binding).predicate(eventId, hostTimezone, selection.startAt, selection.endAt, input.inviteeEmail, excludedBookingId);
  const limit = input.hostDayBookingLimit === undefined
    ? { sql: "SELECT host_day_booking_limit AS cap FROM event_types WHERE id = ?", params: [eventId] }
    : { sql: "SELECT ? AS cap", params: [input.hostDayBookingLimit] };
  const hostScope = input.collective
    ? { sql: "b.event_type_id = ?", params: [eventId] }
    : { sql: "NOT EXISTS (SELECT 1 FROM collective_booking_hosts assigned WHERE assigned.booking_id = b.id)", params: [] };
  const hostDay = {
    sql: `NOT EXISTS (SELECT 1 FROM (${limit.sql}) WHERE cap IS NOT NULL AND (
      SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id
      WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed', 'rescheduled') AND b.id IS NOT ? AND o.host_date = ?
        AND ${hostScope.sql}
    ) >= cap)`,
    params: [...limit.params, excludedBookingId ?? null, hostDate, ...hostScope.params],
  };
  const collective = collectiveClaimPredicate(input);
  const checks = [limits, hostDay, collective];
  if (!input.collective) {
    checks.push(
      groupClaimPredicate(eventId, input.capacity),
      slotLedgerPredicate({ eventId, startAt: selection.startAt, endAt: selection.endAt, occupiedStartAt, occupiedEndAt, excludedBookingId }),
      offeredHoldPredicate(occupiedStartAt, occupiedEndAt, input.linkId),
      paymentHoldPredicate(occupiedStartAt, occupiedEndAt, input.exceptHoldId),
      approvalHoldPredicate(occupiedStartAt, occupiedEndAt, input.exceptApprovalId),
    );
  }
  return { sql: checks.map(check => `(${check.sql})`).join(" AND "), params: checks.flatMap(check => check.params) };
}

/** A public confirmation is admitted by its unconsumed, unexpired selection nonce and any still-valid link. */
export function nonceAdmission(nonceId: string, nonceHash: string, now: string): Admission {
  return {
    sql: `EXISTS (SELECT 1 FROM booking_nonces n WHERE n.id = ? AND n.nonce_hash = ? AND n.consumed_at IS NULL AND n.expires_at > ?
      AND (n.link_id IS NULL OR EXISTS (SELECT 1 FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id WHERE l.id=n.link_id AND l.event_type_id=n.event_type_id AND l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at>n.created_at AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))))`,
    params: [nonceId, nonceHash, now],
  };
}

/** A paid conversion is admitted only by its own still-active payment hold, which consumed the nonce. */
export function holdAdmission(holdId: string): Admission {
  return { sql: "EXISTS (SELECT 1 FROM payment_holds h WHERE h.id = ? AND h.state IN ('held', 'processing'))", params: [holdId] };
}

export function blockedProbe(binding: D1Database, email: string) {
  return binding.prepare(`SELECT ${blockedAddressSql} AS blocked`).bind(...blockedAddressValues(email));
}

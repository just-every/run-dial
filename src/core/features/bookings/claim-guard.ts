import { ownerOfEvent, personOfBooking, personOfEvent } from "../../shared/people-sql";
import { groupClaimPredicate, slotLedgerPredicate } from "../group-events";
import { offeredHoldPredicate, offerableEvent } from "../booking-links";
import { BookingLimits, approvalHoldPredicate } from "../availability";
import { blockedAddressSql, blockedAddressValues } from "../public-abuse";
import { paymentHoldPredicate } from "../payments";
import type { BookingClaim } from "./types";

type Admission = { sql: string; params: unknown[] };
type GuardInput = Pick<BookingClaim, "offerHostRevision" | "event" | "hostTimezone" | "selection" | "invitee" | "occupiedStartAt" | "occupiedEndAt" | "hostDate" | "besideAnother">;
const free = { sql: "1", params: [] };

/** The single atomic slot check (BOOK-002) shared by a free confirmation, a payment hold and a paid
 * conversion: no blocked address, an admitting capability, no overlapping booking or active payment hold,
 * the host-day cap, offered-time holds and booking limits. A paid conversion does not repeat the cap and
 * limits: its hold passed them before the payer was charged, and they do not count live holds, so a booking
 * made or moved in meanwhile would otherwise leave that payment with no booking. */
export async function slotClaimGuard(binding: D1Database, input: GuardInput, admission: Admission, linkId?: string | null, exceptHoldId?: string, exceptApprovalId?: string) {
  const calendar = { eventId: input.event.id };
  // A visit written down after it stood beside another one needs no free time, not even time held for somebody.
  const over = Boolean(input.besideAnother) && Date.parse(input.selection.startAt) <= Date.now();
  const holds = over ? free : offeredHoldPredicate(calendar, input.occupiedStartAt, input.occupiedEndAt, linkId ?? undefined);
  // An approval conversion passes both ids and keeps the checks: a refusal there refunds the payer.
  const paidHold = Boolean(exceptHoldId) && !exceptApprovalId;
  const dayCap = paidHold ? null : input.event.hostDayBookingLimit;
  const limits = paidHold ? free : await new BookingLimits(binding).predicate(input.event.id, input.hostTimezone, input.selection.startAt, input.selection.endAt, input.invitee.email, undefined);
  const approval = over ? free : approvalHoldPredicate(calendar,input.occupiedStartAt,input.occupiedEndAt,exceptApprovalId);
  const paid = over ? free : paymentHoldPredicate(calendar, input.occupiedStartAt, input.occupiedEndAt, exceptHoldId);
  const ledger = slotLedgerPredicate({ eventId: input.event.id, startAt: input.selection.startAt, endAt: input.selection.endAt, occupiedStartAt: input.occupiedStartAt, occupiedEndAt: input.occupiedEndAt, besideAnother: input.besideAnother });
  const group = groupClaimPredicate(input.event.id, input.event.groupCapacity);
  const bound = linkId ? {
    sql: `AND EXISTS (SELECT 1 FROM booking_link_tokens t JOIN booking_links link ON link.id=t.link_id
      JOIN event_types e ON e.id=link.event_type_id
      WHERE t.link_id=? AND (t.token_hash NOT LIKE 'offer1.%' OR
        (${offerableEvent} AND e.updated_at=?
          AND ${ownerOfEvent} AND p.updated_at=?)
          AND link.revoked_at IS NULL AND link.consumed_at IS NULL
          AND link.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
          AND EXISTS (SELECT 1 FROM json_each(link.offered_slots_json) slot
            WHERE json_extract(slot.value,'$.startAt')=? AND json_extract(slot.value,'$.endAt')=?))))`,
    params: [linkId, input.event.updatedAt, input.offerHostRevision ?? null, input.selection.startAt, input.selection.endAt],
  } : { sql: "", params: [] };
  return {
    sql: `NOT ${blockedAddressSql}
      AND ${admission.sql}
      AND ${group.sql} AND ${ledger.sql} AND (? IS NULL OR (SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed', 'rescheduled') AND o.host_date = ? AND ${personOfBooking("b.id")} IS ${personOfEvent("?")}) < ?) AND ${holds.sql} AND ${limits.sql} AND ${paid.sql} AND ${approval.sql} ${bound.sql}`,
    params: [...blockedAddressValues(input.invitee.email), ...admission.params, ...group.params, ...ledger.params, dayCap, input.hostDate, input.event.id, dayCap, ...holds.params, ...limits.params, ...paid.params, ...approval.params, ...bound.params],
  };
}

/** A public confirmation is admitted by its unconsumed, unexpired selection nonce and any still-valid link, while its
 * event takes bookings: one open for requests only is booked by its host alone. */
export function nonceAdmission(nonceId: string, nonceHash: string, now: string): Admission {
  return {
    sql: `EXISTS (SELECT 1 FROM booking_nonces n WHERE n.id = ? AND n.nonce_hash = ? AND n.consumed_at IS NULL AND n.expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM event_types e WHERE e.id=n.event_type_id AND e.request_only=1)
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

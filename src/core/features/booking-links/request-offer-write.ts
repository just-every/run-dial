import { approvalHoldPredicate, BookingLimits } from "../availability";
import { paymentHoldPredicate } from "../payments";
import { blockedAddressSql, blockedAddressValues } from "../public-abuse";
import { createId } from "../../shared/ids";
import type { OfferedSlot } from "./holds";

export type RequestOfferWrite = {
  requestId: string;
  inviteeEmail: string;
  eventRevision: string;
  hostTimezone: string;
  hostId: string | null;
  hostDates: string[];
  message: { subject: string; text: string; html: string };
};

export const requestOfferEventSupported = `e.status = 'published' AND e.group_capacity IS NULL AND e.approval_required = 0
  AND NOT EXISTS (SELECT 1 FROM event_type_prices p WHERE p.event_type_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM event_type_payment_terms p WHERE p.event_type_id = e.id)`;

export const liveRequestOffer = `l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
  AND EXISTS (SELECT 1 FROM booking_link_tokens t WHERE t.link_id = l.id)`;

export async function requestOfferGuards(db: D1Database, eventId: string, slots: OfferedSlot[], offer: RequestOfferWrite) {
  const limits = new BookingLimits(db);
  return [
    {
      sql: `EXISTS (SELECT 1 FROM availability_requests r JOIN event_types e ON e.id = r.event_type_id
        WHERE r.id = ? AND r.invitee_email = ? AND r.state = 'submitted' AND e.id = ? AND e.updated_at = ? AND ${requestOfferEventSupported})
        AND NOT EXISTS (SELECT 1 FROM booking_links l WHERE l.availability_request_id = ? AND ${liveRequestOffer})
        AND NOT ${blockedAddressSql}`,
      params: [offer.requestId, offer.inviteeEmail, eventId, offer.eventRevision, offer.requestId, ...blockedAddressValues(offer.inviteeEmail)],
    },
    ...await Promise.all(slots.map(async (slot, index) => {
      const paid = paymentHoldPredicate(slot.occupiedStartAt, slot.occupiedEndAt, undefined, offer.hostId);
      const approval = approvalHoldPredicate(slot.occupiedStartAt, slot.occupiedEndAt, undefined, offer.hostId);
      const limit = await limits.predicate(eventId, offer.hostTimezone, slot.startAt, slot.endAt, offer.inviteeEmail);
      return {
        sql: `${paid.sql} AND ${approval.sql} AND ${limit.sql}
          AND EXISTS (SELECT 1 FROM event_types e WHERE e.id = ? AND (e.host_day_booking_limit IS NULL OR e.host_day_booking_limit >
            (SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id = o.booking_id
            WHERE o.is_current = 1 AND o.blocks_time = 1 AND b.state IN ('confirmed','rescheduled') AND b.calendar_free_host_id IS ? AND o.host_date = ?)))`,
        params: [...paid.params, ...approval.params, ...limit.params, eventId, offer.hostId, offer.hostDates[index]],
      };
    })),
  ];
}

export function requestOfferMailCommand(db: D1Database, offer: RequestOfferWrite, linkId: string, now: string) {
  return db.prepare(`INSERT INTO delivery_outbox (id, kind, idempotency_key, request_id, payload_json, state, attempts, next_attempt_at, created_at, updated_at)
    SELECT ?, 'mail_send', ?, availability_request_id, ?, 'pending', 0, ?, ?, ?
    FROM booking_links WHERE id = ?`)
    .bind(createId(), `request:${offer.requestId}:offer:${linkId}`, JSON.stringify({
      to: offer.inviteeEmail, recipientRole: "invitee", requestOfferId: linkId, ...offer.message,
    }), now, now, now, linkId);
}

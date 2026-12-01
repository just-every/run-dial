import { liveRequestOffer, requestOfferEventSupported, requestOfferGuards, requestOfferMailCommand, type RequestOfferWrite } from "./request-offer-write";
import { eventHostSql } from "../../shared/scheduling-host";
import { offeredHoldPredicate, type OfferedSlot } from "./holds";
import { createId, nowIso } from "../../shared/ids";
import type { BookingLinkInput, BookingLinkRecord } from "./types";
import { declineOffer, offerMailAdmission, queueOfferMail, type OfferMail } from "./offer-mail";
const fields = "l.offered_slots_json AS offeredSlotsJson,l.hold_until AS holdUntil,l.id,l.event_type_id AS eventTypeId,l.kind,l.overrides_json AS overridesJson,l.expires_at AS expiresAt,l.consumed_at AS consumedAt,l.consumed_booking_id AS consumedBookingId,l.revoked_at AS revokedAt,l.created_at AS createdAt,l.updated_at AS updatedAt,t.token_hash AS tokenHash,l.availability_request_id AS requestId";
export class BookingLinksRepository {
  constructor(private readonly db: D1Database) {}
  async list() { return (await this.db.prepare(`SELECT ${fields} FROM booking_links l LEFT JOIN booking_link_tokens t ON t.link_id=l.id ORDER BY l.created_at DESC`).all<BookingLinkRecord>()).results; }
  async byToken(hash: string) { return this.db.prepare(`SELECT ${fields}, r.invitee_email AS inviteeEmail, (${requestOfferEventSupported}) AS requestOfferSupported,
    EXISTS(SELECT 1 FROM delivery_outbox WHERE idempotency_key='booking-offer:'||l.id||':day-0') AS declinable
    FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id JOIN event_types e ON e.id=l.event_type_id
    LEFT JOIN availability_requests r ON r.id=l.availability_request_id WHERE t.token_hash=?`).bind(hash).first<BookingLinkRecord>(); }
  async byBooking(bookingId:string) { return this.db.prepare(`SELECT ${fields} FROM booking_links l LEFT JOIN booking_link_tokens t ON t.link_id=l.id WHERE l.consumed_booking_id=?`).bind(bookingId).first<BookingLinkRecord>(); }
  async requestOfferStatus(requestId: string) {
    return this.db.prepare(`SELECT (${requestOfferEventSupported}) AS supported, (
      SELECT l.expires_at FROM booking_links l WHERE l.availability_request_id = r.id AND ${liveRequestOffer}
    ) AS activeUntil FROM availability_requests r JOIN event_types e ON e.id = r.event_type_id WHERE r.id = ?`)
      .bind(requestId).first<{ supported: number; activeUntil: string | null }>();
  }
  async create(input: BookingLinkInput, tokenHash: string, slots?: OfferedSlot[], offer?: OfferMail, requestOffer?: RequestOfferWrite) {
    const id = createId(), now = nowIso();
    const holdUntil = input.holdHours ? new Date(Math.min(Date.parse(input.expiresAt),Date.parse(now)+input.holdHours*3600000)).toISOString() : null;
    const offeredSlots = slots ? JSON.stringify(slots) : null;
    const host = slots?.length ? await this.db.prepare("SELECT calendar_free_host_id AS id FROM event_types WHERE id=?").bind(input.eventTypeId).first<{ id: string | null }>() : undefined;
    const guards: Array<{ sql: string; params: Array<string | number | null> }> = (slots ?? []).map(slot => {
      const hold=offeredHoldPredicate(slot.occupiedStartAt,slot.occupiedEndAt,undefined,host?.id);
      return {sql:`NOT EXISTS(SELECT 1 FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id WHERE o.is_current=1 AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled') AND b.calendar_free_host_id IS ${eventHostSql('?')} AND o.occupied_start_at<? AND o.occupied_end_at>?) AND ${hold.sql}`,params:[input.eventTypeId,slot.occupiedEndAt,slot.occupiedStartAt,...hold.params]};
    });
    // Bind the slot list once so twelve offered times stay within D1's parameter limit.
    if (offeredSlots) guards.push({ sql: `NOT EXISTS (
      SELECT 1 FROM active_group_waitlist w, json_each(?) s WHERE w.state='offered'
        AND ${eventHostSql('w.event_type_id')} IS ?
        AND w.occupied_start_at<json_extract(s.value,'$.occupiedEndAt')
        AND w.occupied_end_at>json_extract(s.value,'$.occupiedStartAt')
    )`, params: [offeredSlots, host?.id ?? null] });
    if (requestOffer && slots) guards.push(...await requestOfferGuards(this.db, input.eventTypeId, slots, requestOffer));
    const admission = offer ? offerMailAdmission(offer) : undefined;
    if (admission) guards.push(admission);
    const results = await this.db.batch([
      this.db.prepare(`INSERT INTO booking_links(id,event_type_id,kind,overrides_json,expires_at,created_at,updated_at,offered_slots_json,hold_until,availability_request_id) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${guards.map(g=>`(${g.sql})`).join(" AND ") || "1"}`).bind(id,input.eventTypeId,input.kind,input.overrides ? JSON.stringify(input.overrides) : null,input.expiresAt,now,now,offeredSlots,holdUntil,requestOffer?.requestId ?? null,...guards.flatMap(g=>g.params)),
      this.db.prepare("INSERT INTO booking_link_tokens(id,link_id,token_hash,created_at,updated_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM booking_links WHERE id=?)").bind(createId(),id,tokenHash,now,now,id),
      ...(requestOffer ? [requestOfferMailCommand(this.db, requestOffer, id, now)] : []),
      ...(offer ? queueOfferMail(this.db, id, offer, now) : []),
      ...(admission ? [this.db.prepare(`SELECT 1 WHERE ${admission.sql}`).bind(...admission.params)] : []),
    ]);
    if (admission && !results.at(-1)?.results.length) return { kind: "offer_unavailable" as const };
    return results[0].meta.changes ? { kind: "created" as const, id } : { kind: "slot_taken" as const };
  }
  async decline(tokenHash: string, slug: string) {
    const [, , result] = await declineOffer(this.db, tokenHash, slug, nowIso());
    return result.results.length > 0;
  }
  async revoke(id: string) { const now=nowIso(); return this.db.prepare("UPDATE booking_links SET revoked_at=?,updated_at=? WHERE id=? AND revoked_at IS NULL RETURNING id").bind(now,now,id).first(); }
}

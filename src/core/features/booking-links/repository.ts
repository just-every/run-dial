import type { SessionRecord } from "../operators";
import { isPerson, peopleSql, personOfBooking, personOfEvent, transferredEvent } from "../../shared/people-sql";
import type { EventTypeRecord } from "../event-types";
import { eventGuard, slotGuard } from "./offer-guards";
import { offerableEvent, type OfferAuthority, type OfferGuard } from "./prospect";
import { offeredHoldPredicate, type OfferedSlot } from "./holds";
import { createId, nowIso } from "../../shared/ids";
import type { BookingLinkInput, BookingLinkRecord } from "./types";
const fields = "l.offered_slots_json AS offeredSlotsJson,l.hold_until AS holdUntil,l.id,l.event_type_id AS eventTypeId,l.kind,l.overrides_json AS overridesJson,l.expires_at AS expiresAt,l.consumed_at AS consumedAt,l.consumed_booking_id AS consumedBookingId,l.revoked_at AS revokedAt,l.created_at AS createdAt,l.updated_at AS updatedAt,t.token_hash AS tokenHash";
export class BookingLinksRepository {
  constructor(private readonly db: D1Database) {}
  async list() { return (await this.db.prepare(`SELECT ${fields} FROM booking_links l LEFT JOIN booking_link_tokens t ON t.link_id=l.id ORDER BY l.created_at DESC`).all<BookingLinkRecord>()).results; }
  async byToken(hash: string) { return this.db.prepare(`SELECT ${fields} FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id WHERE t.token_hash=? OR t.token_hash BETWEEN ? AND ?`)
    .bind(hash, `offer1.${hash}.`, `offer1.${hash}/`).first<BookingLinkRecord>(); }
  /** A link's own rules hold for its booking only while the booking is still for the event the link offered. */
  async byBooking(bookingId:string) { return this.db.prepare(`SELECT ${fields} FROM booking_links l JOIN bookings b ON b.id=l.consumed_booking_id AND b.event_type_id=l.event_type_id LEFT JOIN booking_link_tokens t ON t.link_id=l.id WHERE l.consumed_booking_id=?`).bind(bookingId).first<BookingLinkRecord>(); }
  async offer(target: { id: string } | { operation: string }) {
    return this.db.prepare(`SELECT ${fields} FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id
      WHERE ${"id" in target ? "l.id" : "t.id"}=?`).bind("id" in target ? target.id : target.operation).first<BookingLinkRecord>();
  }
  async sponsoredAgents(owner: string) {
    // Revoking a grant must not disable native oversight of outstanding offers.
    return (await this.db.prepare("SELECT id FROM agent_door_agents WHERE sponsor=?").bind(owner).all<{ id: string }>()).results;
  }
  async ownerOffers(session: SessionRecord, operations: { agent: string; operation: string }[], event: string) {
    return (await this.db.prepare(`SELECT ${fields} FROM json_each(?) candidate
      JOIN booking_link_tokens t ON t.id=json_extract(candidate.value,'$.operation')
      JOIN booking_links l ON l.id=t.link_id
      JOIN agent_door_agents a ON a.id=json_extract(candidate.value,'$.agent')
      JOIN oa_operators o ON o.id=a.sponsor AND o.role='owner' AND o.status='active'
      JOIN oa_sessions s ON s.operator_id=o.id AND s.operator_version=o.version
      WHERE o.id=? AND s.id=? AND s.revoked_at IS NULL AND s.expires_at>unixepoch('subsec')*1000
        AND s.kind<>'dev' AND NOT EXISTS (SELECT 1 FROM oa_dev_credentials d WHERE d.credential='oa_sessions' AND d.id=s.id)
        AND l.event_type_id=? AND l.kind='single_use' AND t.token_hash GLOB 'offer1.*'
        AND NOT ${transferredEvent("l.event_type_id")}`)
      .bind(JSON.stringify(operations), session.id, session.sessionId, event).all<BookingLinkRecord>()).results;
  }
  async restrictions() {
    return this.db.prepare(`SELECT id,kind,value FROM blocked_address_rules UNION ALL
      SELECT requested_at AS id,'email' AS kind,email AS value FROM person_erasure_locks ORDER BY id`)
      .all<{ id: string; kind: "email" | "domain"; value: string }>();
  }
  async offerHost(eventId: string) {
    return this.db.prepare(`SELECT p.id,p.updated_at AS updatedAt,p.timezone FROM event_types e
      JOIN ${peopleSql} p ON ${isPerson(personOfEvent("e.id"))}
      WHERE e.id=? AND p.removed_at IS NULL AND ${offerableEvent}`)
      .bind(eventId).first<{ id: string; updatedAt: string; timezone: string }>();
  }
  async create(input: BookingLinkInput, tokenHash: string, slots?: OfferedSlot[],
    offer?: { authority: OfferAuthority; event: EventTypeRecord; id: string; operation: string }) {
    const id = offer?.id ?? createId(), now = nowIso();
    const holdUntil = input.holdHours ? new Date(Math.min(Date.parse(input.expiresAt),Date.parse(now)+input.holdHours*3600000)).toISOString() : null;
    const guards: OfferGuard[] = offer ? [eventGuard(offer.event, offer.authority), {
      sql: "?>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND NOT EXISTS(SELECT 1 FROM booking_link_tokens WHERE id=?)",
      params: [input.expiresAt, offer.operation],
    }] : (slots ?? []).map(slot=> {
      const hold=offeredHoldPredicate({eventId:input.eventTypeId},slot.occupiedStartAt,slot.occupiedEndAt);
      return {sql:`NOT EXISTS(SELECT 1 FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id WHERE o.is_current=1 AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled') AND o.occupied_start_at<? AND o.occupied_end_at>? AND ${personOfBooking("b.id")} IS ${personOfEvent("?")}) AND ${hold.sql}`,params:[slot.occupiedEndAt,slot.occupiedStartAt,input.eventTypeId,...hold.params]};
    });
    // Keep each slot check below D1's parameter limit. No provisional row
    // leaves this transaction unless every slot passes and its token commits.
    const checks = offer ? await Promise.all((slots ?? []).map(async slot => {
      const guard = await slotGuard(this.db, offer.event, offer.authority.host.timezone, slot);
      return this.db.prepare(`DELETE FROM booking_links WHERE id=? AND NOT (${guard.sql})`).bind(id, ...guard.params);
    })) : [];
    const results = await this.db.batch([
      this.db.prepare(`INSERT INTO booking_links(id,event_type_id,kind,overrides_json,expires_at,created_at,updated_at,offered_slots_json,hold_until) SELECT ?,?,?,?,?,?,?,?,? WHERE ${guards.map(g=>`(${g.sql})`).join(" AND ") || "1"}`).bind(id,input.eventTypeId,input.kind,input.overrides ? JSON.stringify(input.overrides) : null,input.expiresAt,now,now,slots ? JSON.stringify(slots) : null,holdUntil,...guards.flatMap(g=>g.params)),
      ...checks,
      this.db.prepare("INSERT INTO booking_link_tokens(id,link_id,token_hash,created_at,updated_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM booking_links WHERE id=?)").bind(offer?.operation ?? createId(),id,tokenHash,now,now,id),
    ]);
    return results.at(-1)!.meta.changes ? id : undefined;
  }
  async revoke(id: string, guard?: OfferGuard) {
    const now = nowIso();
    return this.db.prepare(`UPDATE booking_links SET revoked_at=?,updated_at=? WHERE id=? AND revoked_at IS NULL
      AND (consumed_at IS NULL OR NOT EXISTS (SELECT 1 FROM booking_link_tokens t
        WHERE t.link_id=booking_links.id AND t.token_hash GLOB 'offer1.*'))
      ${guard ? `AND ${guard.sql} AND NOT ${transferredEvent("booking_links.event_type_id")}
        AND consumed_at IS NULL AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')` : ""} RETURNING id`)
      .bind(now, now, id, ...guard?.params ?? []).first();
  }
}

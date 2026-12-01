import { createId } from "../../shared/ids";
import { approvalHoldPredicate } from "../availability";
import { offeredHoldPredicate } from "../booking-links";
import { paymentHoldPredicate } from "../payments";
import { blockedAddressSql, blockedAddressValues } from "../public-abuse";
import { slotLedgerPredicate, type Placement } from "./slot-ledger";

type Entry = { id: string; eventId: string; startAt: string; endAt: string; email: string; slug: string; expiresAt: string };
export type WaitlistSlot = Pick<Placement, "eventId" | "startAt">;

export class GroupWaitlistRepository {
  constructor(private readonly db: D1Database) {}

  async issueSignup(slot: WaitlistSlot, nonceHash: string, now: string, expiresAt: string) {
    await this.db.prepare(`INSERT INTO group_waitlist_signup_nonces
      (id,nonce_hash,event_type_id,start_at,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(createId(), nonceHash, slot.eventId, slot.startAt, expiresAt, now, now).run();
  }

  async expireSignups(now: string) {
    await this.db.prepare("DELETE FROM group_waitlist_signup_nonces WHERE expires_at<=?").bind(now).run();
  }

  async join(slot: Placement, email: string, timezone: string, nonceHash: string, now: string) {
    const ledger = slotLedgerPredicate(slot, "waiting", "full");
    const signup = "nonce_hash=? AND event_type_id=? AND start_at=? AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')";
    const signupParams = [nonceHash, slot.eventId, slot.startAt];
    const joinable = `e.id=? AND e.status='published' AND e.group_waitlist_enabled=1 AND e.request_only=0
      AND ?>strftime('%Y-%m-%dT%H:%M:%fZ','now','+'||e.minimum_notice_minutes||' minutes')
      AND ?=strftime('%Y-%m-%dT%H:%M:%fZ',?,'+'||e.duration_minutes||' minutes')
      AND ?=strftime('%Y-%m-%dT%H:%M:%fZ',?,'-'||e.before_buffer_minutes||' minutes')
      AND ?=strftime('%Y-%m-%dT%H:%M:%fZ',?,'+'||e.after_buffer_minutes||' minutes')
      AND NOT EXISTS(SELECT 1 FROM calendar_connections WHERE status<>'disconnected')
      AND EXISTS (SELECT 1 FROM group_waitlist_signup_nonces WHERE ${signup})
      AND ${ledger.sql}`;
    const slotParams = [slot.eventId, slot.startAt, slot.endAt, slot.startAt, slot.occupiedStartAt, slot.startAt,
      slot.occupiedEndAt, slot.endAt, ...signupParams, ...ledger.params];
    const result = await this.db.batch([
      this.db.prepare(`UPDATE group_waitlist_entries SET state='closed',updated_at=?
        WHERE event_type_id=? AND start_at=? AND email=? AND state='offered' AND expires_at<=?
          AND EXISTS(SELECT 1 FROM event_types e WHERE ${joinable})`)
        .bind(now, slot.eventId, slot.startAt, email, now, ...slotParams),
      this.db.prepare(`INSERT INTO group_waitlist_entries
        (id,event_type_id,start_at,end_at,occupied_start_at,occupied_end_at,email,timezone,state,created_at,updated_at)
        SELECT ?,e.id,?,?,?,?,?,?,'waiting',?,? FROM event_types e WHERE ${joinable}
          AND NOT ${blockedAddressSql}
          AND NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=?)
          AND NOT EXISTS (SELECT 1 FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
            WHERE b.event_type_id=e.id AND b.invitee_email_folded=? AND b.state IN ('confirmed','rescheduled') AND o.start_at=? AND o.blocks_time=1)
          ON CONFLICT DO NOTHING`)
        .bind(createId(), slot.startAt, slot.endAt, slot.occupiedStartAt, slot.occupiedEndAt, email, timezone, now, now,
          ...slotParams, ...blockedAddressValues(email), email, email, slot.startAt),
      // The public response discloses slot availability only. It cannot reveal
      // whether the supplied address already booked, joined, or is blocked.
      this.db.prepare(`SELECT 1 FROM event_types e WHERE ${joinable}`).bind(...slotParams),
      this.db.prepare(`DELETE FROM group_waitlist_signup_nonces WHERE ${signup}`).bind(...signupParams),
    ]);
    return result[2].results.length > 0;
  }

  activeOffer(id: string) {
    return this.db.prepare(`SELECT w.id,w.event_type_id AS eventId,w.start_at AS startAt,w.end_at AS endAt,w.email,
      e.slug,w.expires_at AS expiresAt FROM active_group_waitlist w JOIN event_types e ON e.id=w.event_type_id
      WHERE w.id=? AND w.state='offered'`).bind(id).first<Entry>();
  }

  async due(slot?: WaitlistSlot) {
    return (await this.db.prepare(`SELECT w.id,w.event_type_id AS eventId,w.start_at AS startAt,e.slug
      FROM active_group_waitlist w JOIN event_types e ON e.id=w.event_type_id
      WHERE w.state='waiting' ${slot ? "AND w.event_type_id=? AND w.start_at=?" : ""}
        AND NOT EXISTS (SELECT 1 FROM active_group_waitlist earlier WHERE earlier.event_type_id=w.event_type_id
          AND earlier.start_at=w.start_at AND earlier.state='waiting' AND earlier.enqueue_order<w.enqueue_order)
        AND (SELECT count(*) FROM booking_occurrences o JOIN bookings b ON b.id=o.booking_id
          WHERE b.event_type_id=w.event_type_id AND o.start_at=w.start_at AND o.end_at=w.end_at AND o.is_current=1
            AND o.blocks_time=1 AND b.state IN ('confirmed','rescheduled'))
          + (SELECT count(*) FROM active_group_waitlist offer WHERE offer.event_type_id=w.event_type_id
            AND offer.start_at=w.start_at AND offer.state='offered') < e.group_capacity
      ORDER BY w.start_at,w.enqueue_order LIMIT 25`).bind(...(slot ? [slot.eventId, slot.startAt] : []))
      .all<Pick<Entry, "id" | "eventId" | "slug" | "startAt">>()).results;
  }

  async promote(id: string, slot: Placement, expiresAt: string, now: string) {
    const ledger = slotLedgerPredicate(slot, "offered");
    const interval = [slot.occupiedStartAt, slot.occupiedEndAt] as const;
    const holds = [offeredHoldPredicate(...interval), paymentHoldPredicate(...interval), approvalHoldPredicate(...interval)];
    await this.db.batch([
      this.db.prepare(`UPDATE group_waitlist_entries SET state='offered',expires_at=?,updated_at=? WHERE id=? AND state='waiting'
        AND ?>strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND id=(SELECT id FROM active_group_waitlist WHERE event_type_id=? AND start_at=? AND state='waiting' ORDER BY enqueue_order LIMIT 1)
        AND ${ledger.sql} AND ${holds.map(hold => hold.sql).join(" AND ")}`)
        .bind(expiresAt, now, id, expiresAt, slot.eventId, slot.startAt, ...ledger.params, ...holds.flatMap(hold => hold.params)),
      this.db.prepare(`INSERT INTO delivery_outbox(id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
        SELECT ?,'mail_send',?,json_object('groupWaitlistEntryId',id,'to',email),'pending',0,?,?,?
        FROM group_waitlist_entries WHERE id=? AND state='offered' AND expires_at=? AND updated_at=?
        ON CONFLICT(idempotency_key) DO NOTHING`).bind(createId(), `group-waitlist:${id}:offer`, now, now, now, id, expiresAt, now),
    ]);
  }
}

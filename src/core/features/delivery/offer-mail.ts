import { blockedAddressSql, blockedAddressValues } from "../public-abuse";
import type { DeliveryOutboxRecord } from "./repository";

/** A queued message is only a command. Recheck its authority just before sending. */
export async function offerMailAuthorized(db: D1Database, record: DeliveryOutboxRecord, payload: Record<string, unknown>, now: string) {
  if (payload.bookingOfferId === undefined) return true;
  if (typeof payload.to !== "string" || typeof payload.bookingOfferId !== "string") return false;
  const address = blockedAddressValues(payload.to);
  return Boolean(await db.prepare(`SELECT 1 FROM booking_links l
    JOIN booking_link_tokens t ON t.link_id=l.id
    JOIN event_types e ON e.id=l.event_type_id
    JOIN operators host ON host.id=?
    JOIN oa_operators authority ON authority.id=host.id
    JOIN delivery_outbox d ON d.id=? AND d.state='processing' AND d.attempts=?
    WHERE l.id=? AND l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at>?
      AND e.status<>'disabled' AND e.request_only=0
      AND EXISTS(SELECT 1 FROM json_each(l.offered_slots_json) s WHERE json_extract(s.value,'$.startAt')>?)
      AND host.access_generation=? AND host.removed_at IS NULL AND host.erased_at IS NULL
      AND authority.status='active' AND authority.role='owner'
      AND NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=?)
      AND NOT ${blockedAddressSql}`)
    .bind(payload.offerHostId, record.id, record.attempts, payload.bookingOfferId, now, now,
      payload.offerHostGeneration, address[0], ...address).first());
}

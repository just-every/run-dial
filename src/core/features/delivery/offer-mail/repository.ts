import { sql } from "drizzle-orm";
import { deliveryOutbox } from "../../../platform/db/provider-schema";
import { blockedAddressSql, blockedAddressValues } from "../../public-abuse";
import type { DeliveryOutboxRecord } from "../repository";

function offerStep(key: string) {
  return key.endsWith(":day-5") ? 5 : key.endsWith(":day-2") ? 2 : 0;
}

/** A late delivery moves the next one back, even if both were already due. */
export function offerMailDue(now: string) {
  const key = sql`COALESCE(json_extract(${deliveryOutbox.payloadJson}, '$.providerIdempotencyKey'), ${deliveryOutbox.idempotencyKey})`;
  const offer = sql`json_extract(${deliveryOutbox.payloadJson}, '$.bookingOfferId')`;
  return sql`CASE WHEN json_valid(${deliveryOutbox.payloadJson}) AND ${offer} IS NOT NULL THEN NOT EXISTS (
    SELECT 1 FROM delivery_outbox previous
    WHERE previous.idempotency_key = 'booking-offer:' || ${offer} || CASE substr(${key}, -6)
      WHEN ':day-2' THEN ':day-0' WHEN ':day-5' THEN ':day-2' END
      AND (previous.state IN ('pending', 'processing') OR (
        previous.state = 'succeeded' AND strftime('%Y-%m-%dT%H:%M:%fZ', previous.succeeded_at,
          CASE substr(${key}, -6) WHEN ':day-2' THEN '+2 days' ELSE '+3 days' END) > ${now}
      ))
  ) ELSE 1 END`;
}

/** A queued message is only a command. Recheck its authority just before sending. */
export async function offerMailAuthorized(db: D1Database, record: DeliveryOutboxRecord, payload: Record<string, unknown>, now: string) {
  if (payload.bookingOfferId === undefined) return true;
  if (typeof payload.to !== "string" || typeof payload.bookingOfferId !== "string") return false;
  const key = typeof payload.providerIdempotencyKey === "string" ? payload.providerIdempotencyKey : record.idempotencyKey;
  const step = offerStep(key);
  const previousKey = step ? `booking-offer:${payload.bookingOfferId}:day-${step === 2 ? 0 : 2}` : null;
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
      AND (? IS NULL OR EXISTS(SELECT 1 FROM delivery_outbox previous
        WHERE previous.idempotency_key=? AND previous.state='succeeded'
          AND strftime('%Y-%m-%dT%H:%M:%fZ', previous.succeeded_at, ?) <= ?))
      AND NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=?)
      AND NOT ${blockedAddressSql}`)
    .bind(payload.offerHostId, record.id, record.attempts, payload.bookingOfferId, now, now,
      payload.offerHostGeneration, previousKey, previousKey, step === 2 ? "+2 days" : "+3 days", now,
      address[0], ...address).first());
}

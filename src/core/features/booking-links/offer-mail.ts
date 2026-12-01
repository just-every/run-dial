import { createId } from "../../shared/ids";
import type { SessionRecord } from "../operators";
import { blockedAddressSql, blockedAddressValues } from "../public-abuse";

export type OfferMail = {
  recipient: string;
  host: Pick<SessionRecord, "id" | "email">;
  hostName: string;
  eventTitle: string;
  url: string;
};

const offerDayMs = 86_400_000;

export function offerMailAdmission(offer: OfferMail) {
  const address = blockedAddressValues(offer.recipient);
  return {
    sql: `EXISTS(SELECT 1 FROM operators host JOIN oa_operators authority ON authority.id=host.id
      WHERE host.id=? AND host.normalized_email=? AND host.removed_at IS NULL AND host.erased_at IS NULL
        AND authority.status='active' AND authority.role='owner')
      AND NOT EXISTS(SELECT 1 FROM person_erasure_locks WHERE email=?) AND NOT ${blockedAddressSql}`,
    params: [offer.host.id, offer.host.email.trim().toLowerCase(), address[0], ...address],
  };
}

export function queueOfferMail(db: D1Database, linkId: string, offer: OfferMail, now: string) {
  return [0, 2, 5].map(day => {
    const subject = day === 0 ? `Choose a time for ${offer.eventTitle}`
      : day === 2 ? `Reminder: Choose a time for ${offer.eventTitle}`
      : `Final reminder: Choose a time for ${offer.eventTitle}`;
    const text = `${offer.hostName} offered you times for ${offer.eventTitle}. Open the offer to choose a time or decline.\n\n${offer.url}`;
    const dueAt = new Date(Date.parse(now) + day * offerDayMs).toISOString();
    const payload = JSON.stringify({
      to: offer.recipient, replyTo: offer.host.email, subject, text,
      bookingOfferId: linkId, offerHostId: offer.host.id,
    });
    return db.prepare(`INSERT INTO delivery_outbox
      (id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
      SELECT ?,'mail_send',?,json_set(?, '$.offerHostGeneration', host.access_generation),'pending',0,?,?,?
      FROM operators host WHERE host.id=? AND EXISTS(SELECT 1 FROM booking_links WHERE id=?)`)
      .bind(createId(), `booking-offer:${linkId}:day-${day}`, payload, dueAt, now, now, offer.host.id, linkId);
  });
}

export function declineOffer(db: D1Database, tokenHash: string, slug: string, now: string) {
  const noticeId = createId();
  // The first decline writes the notification and revokes the link in one D1 batch.
  // A concurrent booking or revocation can win, but cannot leave a partial decline.
  return db.batch([
    db.prepare(`INSERT INTO delivery_outbox
      (id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at)
      SELECT ?,'mail_send','booking-offer:'||l.id||':declined',json_object(
        'to',json_extract(original.payload_json,'$.replyTo'),
        'recipientRole','operator',
        'operatorAccess',json_object('id',json_extract(original.payload_json,'$.offerHostId'),
          'generation',json_extract(original.payload_json,'$.offerHostGeneration')),
        'subject','Time offer declined: '||e.title,
        'text','An invitee declined your offer for '||e.title||'. Any held times have been released.'
      ),'pending',0,?,?,?
      FROM booking_link_tokens t JOIN booking_links l ON l.id=t.link_id
      JOIN event_types e ON e.id=l.event_type_id
      JOIN delivery_outbox original ON original.idempotency_key='booking-offer:'||l.id||':day-0'
      WHERE t.token_hash=? AND e.slug=? AND e.status<>'disabled' AND e.request_only=0
        AND l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at>?
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(noticeId, now, now, now, tokenHash, slug, now),
    db.prepare(`UPDATE booking_links SET revoked_at=?, updated_at=?
      WHERE id=(SELECT link_id FROM booking_link_tokens WHERE token_hash=?)
        AND EXISTS(SELECT 1 FROM delivery_outbox WHERE id=?)`).bind(now, now, tokenHash, noticeId),
    db.prepare(`SELECT 1 FROM booking_link_tokens t JOIN booking_links l ON l.id=t.link_id
      JOIN event_types e ON e.id=l.event_type_id
      JOIN delivery_outbox notice ON notice.idempotency_key='booking-offer:'||l.id||':declined'
      WHERE t.token_hash=? AND e.slug=? AND l.revoked_at IS NOT NULL AND l.expires_at>?`).bind(tokenHash, slug, now),
  ]);
}

/** Resolve a consumed routing capability while creating a booking selection nonce.
 * The visitor's routing nonce grants attribution only to its matched event and host. */
export const routingSubmissionForSelection = `(
  SELECT s.id
  FROM routing_capabilities c
  JOIN routing_submissions s ON s.id = c.submission_id AND s.form_id = c.form_id
  WHERE c.nonce_hash = ? AND c.consumed_at IS NOT NULL AND c.expires_at > ?
    AND s.event_type_id = ? AND s.host_id = ? AND s.state = 'matched' AND s.booked_at IS NULL
)`;

/** A selection, pending payment or approval does not convert. Only the winning
 * booking claim can set the first conversion, in the same batch as the booking. */
export function routingConversionStatement(db: D1Database, bookingId: string, nonceId: string, now: string) {
  return db.prepare(`UPDATE routing_submissions SET booked_at = ?, booking_id = ?, updated_at = ?
    WHERE id = (SELECT routing_submission_id FROM booking_nonces WHERE id = ?)
      AND booked_at IS NULL AND event_type_id = (SELECT event_type_id FROM bookings WHERE id = ?)`)
    .bind(now, bookingId, now, nonceId, bookingId);
}

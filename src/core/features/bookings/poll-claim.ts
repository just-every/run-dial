export type PollBookingSource = {
  pollId: string;
  candidate: { id: string; startAt: string; endAt: string };
  holdLinkId: string | null;
  participants: { id: string; email: string }[];
};

export const pollEventRequiresPayment = (eventId: string) => `
  EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id = ${eventId})
  OR EXISTS (SELECT 1 FROM event_type_payment_terms WHERE event_type_id = ${eventId}
    AND (deposit_kind <> 'none' OR late_cancel_fee_cents > 0 OR no_show_fee_cents > 0))`;

/** A closed poll is the receipt. The winner and the participant snapshot must still match at the slot claim. */
export function pollBookingAdmission(source: PollBookingSource, event: { id: string; updatedAt: string }) {
  const { pollId, candidate, holdLinkId, participants } = source;
  return {
    sql: `EXISTS (
      SELECT 1 FROM meeting_polls p JOIN poll_candidates c ON c.poll_id = p.id JOIN event_types e ON e.id = p.event_type_id
      WHERE p.id = ? AND c.id = ? AND c.start_at = ? AND c.end_at = ? AND p.hold_link_id IS ?
        AND p.state = 'open' AND e.id = ? AND e.updated_at = ? AND e.status = 'published'
        AND e.request_only = 0 AND e.approval_required = 0 AND NOT (${pollEventRequiresPayment("e.id")})
        AND c.start_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND (SELECT count(*) FROM poll_participants WHERE poll_id = p.id) = ?
        AND NOT EXISTS (
          SELECT 1 FROM poll_participants person WHERE person.poll_id = p.id AND (
            EXISTS (SELECT 1 FROM person_erasure_locks WHERE email = person.email)
            OR NOT EXISTS (SELECT 1 FROM json_each(?) supplied
              WHERE json_extract(supplied.value, '$.id') = person.id AND json_extract(supplied.value, '$.email') = person.email)
          )
        )
    )`,
    params: [pollId, candidate.id, candidate.startAt, candidate.endAt, holdLinkId, event.id, event.updatedAt,
      participants.length, JSON.stringify(participants.map(({ id, email }) => ({ id, email })))],
  };
}

export function closePollStatements(db: D1Database, pollId: string, now: string, confirmation?: { bookingId: string; candidateId: string }) {
  const open = "EXISTS (SELECT 1 FROM meeting_polls WHERE id = ? AND state = 'open')";
  const committed = confirmation ? "AND EXISTS (SELECT 1 FROM bookings WHERE id = ?)" : "";
  const guard = confirmation ? [confirmation.bookingId] : [];
  return [
    db.prepare(`UPDATE delivery_outbox SET state = 'failed', last_error_code = 'poll_closed', updated_at = ?
      WHERE state = 'pending' AND json_extract(payload_json, '$.pollParticipantId') IN (SELECT id FROM poll_participants WHERE poll_id = ?)
      AND ${open} ${committed}`).bind(now, pollId, pollId, ...guard),
    db.prepare(`UPDATE booking_links SET revoked_at = ?, updated_at = ? WHERE revoked_at IS NULL
      AND id = (SELECT hold_link_id FROM meeting_polls WHERE id = ?) AND ${open} ${committed}`).bind(now, now, pollId, pollId, ...guard),
    confirmation
      ? db.prepare(`UPDATE meeting_polls SET state = 'closed', booked_candidate_id = ?, booking_id = ?, updated_at = ?
          WHERE id = ? AND state = 'open' ${committed}`).bind(confirmation.candidateId, confirmation.bookingId, now, pollId, ...guard)
      : db.prepare("UPDATE meeting_polls SET state = 'closed', updated_at = ? WHERE id = ? AND state = 'open'").bind(now, pollId),
  ];
}

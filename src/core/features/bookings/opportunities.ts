type Association = {
  id: string;
  revision: number;
  bookingReference: string;
  installationId: string;
  opportunityId: string | null;
  applicationId: string;
  recordedAt: string;
  method: "oauth_client_credentials";
};

const fields = `id, revision, booking_id AS bookingReference, installation_id AS installationId,
  opportunity_id AS opportunityId, application_id AS applicationId, recorded_at AS recordedAt,
  'oauth_client_credentials' AS method`;

// Only project onto bookings already admitted and paged by the native report.
// Keep superseded references and internal retry hashes out of the agent result.
export async function reportOpportunities(db: D1Database, bookingIds: string[]) {
  const rows = await db.prepare(`SELECT ${fields} FROM booking_opportunities
    WHERE id IN (SELECT (SELECT id FROM booking_opportunities WHERE booking_id=j.value
      ORDER BY revision DESC LIMIT 1) FROM json_each(?) j) AND opportunity_id IS NOT NULL`)
    .bind(JSON.stringify(bookingIds)).all<Association>();
  return new Map(rows.results.map(row => [row.bookingReference, row]));
}

export async function opportunityHistory(db: D1Database, bookingId: string) {
  return (await db.prepare(`SELECT ${fields} FROM booking_opportunities WHERE booking_id=? ORDER BY revision`)
    .bind(bookingId).all<Association>()).results;
}

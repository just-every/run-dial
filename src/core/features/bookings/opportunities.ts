import { createId, nowIso } from "../../shared/ids";
import { nativeHostBooking } from "./delegation";
import { operatorBookingOrder, operatorBookingWhere, type OperatorBookingFilters } from "./operator-filters";

export type Association = {
  id: string;
  revision: number;
  bookingReference: string;
  installationId: string;
  opportunityId: string | null;
  applicationId: string;
  recordedAt: string;
  method: "oauth_client_credentials" | "signed_agent";
};

// Machine writers are registered applications. A door agent records its own ID with this prefix.
export const opportunityFields = `id, revision, booking_id AS bookingReference, installation_id AS installationId,
  opportunity_id AS opportunityId, application_id AS applicationId, recorded_at AS recordedAt,
  CASE WHEN application_id LIKE 'agent:%' THEN 'signed_agent' ELSE 'oauth_client_credentials' END AS method`;

/**
 * Append a link from the signed door under the machine route's rules: name the
 * latest receipt, and leave another installation's current link alone.
 */
export function linkOpportunity(db: D1Database, link: { bookingId: string; installationId: string;
  opportunityId: string | null; supersedes: string | null; agentId: string; operationId: string }) {
  return db.prepare(`INSERT INTO booking_opportunities
    (id, booking_id, revision, installation_id, opportunity_id, application_id, recorded_at, request_hash)
    SELECT ?, b.id, COALESCE(p.revision,0)+1, ?, ?, ?, ?, ?
    FROM bookings b LEFT JOIN booking_opportunities p ON p.id=(SELECT id FROM booking_opportunities
      WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1)
    WHERE b.id=? AND b.event_type_id IS NOT NULL AND b.imported=0 AND ${nativeHostBooking}
      AND p.id IS ? AND p.opportunity_id IS NOT ? AND (p.opportunity_id IS NULL OR p.installation_id=?)
      AND EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)
      AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email=b.invitee_email_folded)
    RETURNING id, revision, recorded_at AS recordedAt`)
    .bind(createId(), link.installationId, link.opportunityId, "agent:" + link.agentId, nowIso(), "agent:" + link.operationId,
      link.bookingId, link.supersedes, link.opportunityId, link.installationId)
    .first<{ id: string; revision: number; recordedAt: string }>();
}

// Only project onto bookings already admitted and paged by the native report.
// Keep superseded references and internal retry hashes out of the agent result.
export async function reportOpportunities(db: D1Database, bookingIds: string[]) {
  const rows = await db.prepare(`SELECT ${opportunityFields} FROM booking_opportunities
    WHERE id IN (SELECT (SELECT id FROM booking_opportunities WHERE booking_id=j.value
      ORDER BY revision DESC LIMIT 1) FROM json_each(?) j) AND opportunity_id IS NOT NULL`)
    .bind(JSON.stringify(bookingIds)).all<Association>();
  return new Map(rows.results.map(row => [row.bookingReference, row]));
}

export async function opportunityHistory(db: D1Database, bookingId: string) {
  return (await db.prepare(`SELECT ${opportunityFields} FROM booking_opportunities WHERE booking_id=? ORDER BY revision`)
    .bind(bookingId).all<Association>()).results;
}

type Match = Association & {
  bookingId: string;
  state: string;
  occurrenceId: string;
  startAt: string;
  endAt: string;
  status: string | null;
  markedAt: string | null;
};

// Resolve the latest revision across ALL installations, including withdrawals.
// Only the default host owns unassigned events. A transfer takes effect on read.
export async function opportunityBookings(db: D1Database,
  lookup: { hostId: string } & ({ installationId: string; opportunityId: string } | { id: string }),
  filters: OperatorBookingFilters & { limit: number; offset: number }) {
  const { clause, values } = operatorBookingWhere(filters, nowIso());
  const byId = "id" in lookup;
  const members = `FROM bookings b
    ${byId ? "LEFT" : "INNER"} JOIN (SELECT ${opportunityFields} FROM booking_opportunities) r
      ON r.bookingReference=b.id AND r.id=(SELECT id FROM booking_opportunities WHERE booking_id=b.id ORDER BY revision DESC LIMIT 1)
    JOIN booking_occurrences o ON ${clause}
    LEFT JOIN api_event_hosts h ON h.event_type_id=b.event_type_id
    LEFT JOIN booking_attendance a ON a.booking_id=b.id
    WHERE ${byId ? "b.id=?" : "r.installationId=? AND r.opportunityId=? AND b.imported=0"}
      AND b.event_type_id IS NOT NULL AND COALESCE(h.host_id,(SELECT id FROM host_profiles WHERE singleton_key='default'))=?`;
  const args = [...values, ...(byId ? [lookup.id] : [lookup.installationId, lookup.opportunityId]), lookup.hostId];
  // Keep provenance, count and page in one read transaction.
  const [count, page] = await db.batch([
    db.prepare(`SELECT count(*) AS totalCount ${members}`).bind(...args),
    db.prepare(`SELECT r.*, b.id AS bookingId, b.state, o.id AS occurrenceId, o.start_at AS startAt, o.end_at AS endAt,
      a.status, a.marked_at AS markedAt ${members} ORDER BY ${operatorBookingOrder(filters)} LIMIT ? OFFSET ?`)
      .bind(...args, filters.limit, filters.offset),
  ]);
  const bookings = (page.results as Match[]).map(({ bookingId, state, occurrenceId, startAt, endAt, status, markedAt, ...opportunityAssociation }) => ({
    id: bookingId, state, opportunityAssociation: opportunityAssociation.opportunityId ? opportunityAssociation : null,
    occurrence: { id: occurrenceId, startAt, endAt },
    attendance: status ? { status, markedAt } : null,
  }));
  return { bookings, totalCount: (count.results[0] as { totalCount: number }).totalCount };
}

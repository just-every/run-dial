import { encodeTime } from "ulid";
import { nativeHostBooking } from "./delegation";
import { addressOf, noAddress } from "../../shared/no-address";
import type { PersonFilter } from "../../shared/people-sql";
import { attributionKeys } from "./link-context";
import { opportunityFields, type Association } from "./opportunities";

const types = {
  created: "booking.created.v1", rescheduled: "booking.rescheduled.v1",
  cancelled: "booking.canceled.v1", calendar_cancelled: "booking.canceled.v1",
} as const;

// History IDs carry the time they were made, just before their write commits.
// Hold back the newest so a slower write cannot land behind a saved position.
const settleMs = 30_000;
const firstAt = (ms: number) => encodeTime(ms, 10) + "0".repeat(16);

type Row = {
  eventId: string; action: keyof typeof types | "attendance_marked"; occurredAt: string; actor: string;
  reason: string | null; previousStartAt: string | null; startAt: string | null; occurrenceId: string | null;
  bookingId: string; eventTypeId: string | null; eventTitle: string; imported: number; attributionJson: string;
  inviteeName: string; inviteeEmail: string; contactStopped: number;
  state: string; currentOccurrenceId: string; currentStartAt: string; currentEndAt: string;
  attendance: string | null; markedAt: string | null; association: string | null;
  personId: string | null; personHandle: string | null; personName: string | null;
};

/**
 * Every booking, move, cancellation and attendance mark on the native host,
 * oldest first and once each. The event ID and type match the booking webhook.
 * A moved-in booking's creation is left out: its ID is derived from the source
 * and carries no time, so it has no place in this order. Later changes appear.
 */
export async function bookingChanges(db: D1Database, after: string | undefined, limit: number, now: number, person?: PersonFilter) {
  const settled = now - settleMs;
  const position = after?.includes("T") && after.includes(":") ? firstAt(Date.parse(after)) : after ?? "";
  const { results } = await db.prepare(`SELECT h.id AS eventId, h.action, h.created_at AS occurredAt, h.actor_type AS actor,
      h.reason, h.previous_start_at AS previousStartAt, COALESCE(h.new_start_at, was.start_at) AS startAt, h.occurrence_id AS occurrenceId,
      b.id AS bookingId, b.event_type_id AS eventTypeId, b.event_title AS eventTitle, b.imported, b.attribution_json AS attributionJson,
      b.invitee_name AS inviteeName, b.invitee_email AS inviteeEmail,
      EXISTS (SELECT 1 FROM blocked_address_rules WHERE kind='email' AND value=b.invitee_email_folded) AS contactStopped,
      b.state, o.id AS currentOccurrenceId, o.start_at AS currentStartAt, o.end_at AS currentEndAt,
      a.status AS attendance, a.marked_at AS markedAt, whose.id AS personId, whose.handle AS personHandle, whose.name AS personName,
      (SELECT json_object('id',id,'revision',revision,'bookingReference',bookingReference,'installationId',installationId,
        'opportunityId',opportunityId,'applicationId',applicationId,'recordedAt',recordedAt,'method',method)
        FROM (SELECT ${opportunityFields} FROM booking_opportunities) r WHERE r.bookingReference=b.id ORDER BY r.revision DESC LIMIT 1) AS association
    FROM booking_history h JOIN bookings b ON b.id=h.booking_id
    JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    LEFT JOIN booking_occurrences was ON was.id=h.occurrence_id
    LEFT JOIN booking_attendance a ON a.booking_id=b.id
    LEFT JOIN booking_people owned ON owned.booking_id=b.id LEFT JOIN api_hosts whose ON whose.id=owned.host_id
    WHERE h.id>? AND h.id<? AND ${nativeHostBooking} ${person === undefined ? "" : "AND owned.host_id IS ?"} AND NOT (b.imported=1 AND h.action='created')
      AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email=b.invitee_email_folded)
    ORDER BY h.id LIMIT ?`).bind(position, firstAt(settled), ...(person === undefined ? [] : [person]), limit + 1).all<Row>();
  const page = results.slice(0, limit);
  return {
    changes: page.map(row => {
      const marked = row.action === "attendance_marked";
      const attribution = JSON.parse(row.attributionJson) as Record<string, unknown>;
      const association = row.association ? JSON.parse(row.association) as Association : null;
      return {
        eventId: row.eventId,
        type: row.action !== "attendance_marked" ? types[row.action] : row.reason === "no_show" ? "booking.no-show.v1" : "booking.attendance.v1",
        occurredAt: row.occurredAt, actor: row.actor,
        attendance: marked ? row.reason : null, reason: marked ? null : row.reason,
        previousStartAt: row.previousStartAt, startAt: row.startAt, occurrenceId: row.occurrenceId,
        booking: {
          ...(row.personId ? { person: { id: row.personId, handle: row.personHandle!, name: row.personName! } } : {}),
          id: row.bookingId, eventTypeId: row.eventTypeId, eventTitle: row.eventTitle, imported: Boolean(row.imported),
          attribution: Object.fromEntries(attributionKeys.flatMap(key => typeof attribution[key] === "string" ? [[key, attribution[key]]] : [])),
          invitee: { name: row.inviteeName, email: addressOf(row.inviteeEmail), ...(noAddress(row.inviteeEmail) ? { client: row.inviteeEmail } : {}), contactStopped: Boolean(row.contactStopped) },
          state: row.state, occurrence: { id: row.currentOccurrenceId, startAt: row.currentStartAt, endAt: row.currentEndAt },
          attendance: row.attendance ? { status: row.attendance, markedAt: row.markedAt } : null,
          opportunityAssociation: association,
        },
      };
    }),
    cursor: page.at(-1)?.eventId ?? after ?? null, more: results.length > limit,
    completeThrough: new Date(settled).toISOString(),
  };
}

/** What a person who asked to stop still has booked. No notice about these will reach them. */
export async function upcomingFor(db: D1Database, emails: string[], now: string) {
  return (await db.prepare(`SELECT b.id, b.event_title AS eventTitle, b.state, o.id AS occurrenceId, o.start_at AS startAt
    FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    WHERE b.invitee_email_folded IN (SELECT value FROM json_each(?)) AND b.state<>'cancelled' AND o.start_at>? AND ${nativeHostBooking}
    ORDER BY o.start_at, b.id LIMIT 100`).bind(JSON.stringify(emails), now)
    .all<{ id: string; eventTitle: string; state: string; occurrenceId: string; startAt: string }>()).results;
}

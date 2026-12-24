import { addressOf } from "../../shared/no-address";
import { peopleSql, personOfBooking } from "../../shared/people-sql";
import { operatorBookingWhere, operatorBookingOrder, type OperatorBookingFilters } from "./operator-filters";

export type BookingExportRow = {
  bookingId: string;
  eventTypeId: string | null;
  eventTitle: string;
  state: string;
  inviteeName: string;
  /** Empty for a client without an email address. */
  inviteeEmail: string | null;
  hostTimezone: string;
  inviteeTimezone: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  createdAt: string;
  /** Whose visit it is, by name, the first person included. */
  person: string | null;
  /** The number a client gave in a phone question. For somebody without an address it is the only way to reach them. */
  inviteePhone: string | null;
  attendance: string | null;
  attendanceNote: string | null;
  cancelledReason: string | null;
};

/** A read-only reporting projection, never a hydrated record or the install archive.
 * Deliberately omit capabilities, every other answer, delivery payloads, links and provider credentials.
 * Display pagination is ignored: every row matching the shared predicate is selected.
 */
export async function bookingExportRows(db: D1Database, filters: OperatorBookingFilters, now: string) {
  const { clause, values } = operatorBookingWhere(filters, now);
  const result = await db.prepare(`SELECT b.id AS bookingId, b.event_type_id AS eventTypeId, b.event_title AS eventTitle,
      b.state, b.invitee_name AS inviteeName, b.invitee_email AS inviteeEmail,
      b.host_timezone AS hostTimezone, b.invitee_timezone AS inviteeTimezone,
      o.start_at AS startAt, o.end_at AS endAt, b.duration_minutes AS durationMinutes, b.created_at AS createdAt,
      (SELECT p.name FROM ${peopleSql} p WHERE p.id=${personOfBooking("b.id")} OR p.is_first=1 ORDER BY p.is_first LIMIT 1) AS person,
      (SELECT json_extract(a.value_json,'$') FROM booking_answers a WHERE a.booking_id=b.id AND a.question_kind='phone' ORDER BY a.created_at,a.id LIMIT 1) AS inviteePhone,
      attended.status AS attendance, attended.note AS attendanceNote, b.cancelled_reason AS cancelledReason
    FROM bookings b JOIN booking_occurrences o ON ${clause} LEFT JOIN booking_attendance attended ON attended.booking_id=b.id
    ORDER BY ${operatorBookingOrder(filters)}`).bind(...values).all<BookingExportRow & { inviteeEmail: string }>();
  // A sheet that goes to another service names no address where there is none.
  return result.results.map(row => ({ ...row, inviteeEmail: addressOf(row.inviteeEmail) }));
}

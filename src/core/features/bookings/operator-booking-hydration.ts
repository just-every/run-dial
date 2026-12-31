import { deliveryStatusColumns, noticeColumns, type NoticeMetadata } from "../delivery";
import { deskMoneyOf } from "./desk-money";
import { requestColumns, normalizeRequest, type RescheduleRequest } from "./reschedule-requests";
import { evaluateChangePolicy, defaultInheritedChangePolicyWindows } from "../../shared/change-policy";
import { personOfBooking, type PersonRef } from "../../shared/people-sql";
import { remindersResting } from "../../shared/set-aside-mail";
import { without } from "../../shared/without";
import type { EventBookingPolicy } from "../../shared/booking-policy";
import type { BookingCalendarConflict, BookingDelivery, BookingHistoryEntry, BookingOccurrence, BookingRecord } from "./types";

export type OperatorBookingRow = {
  imported: number;
  attributionJson: string;
  postBookingRedirectUrl: string | null;
  id: string;
  eventTypeId: string | null;
  eventSlug: string;
  eventTitle: string;
  locationType: string;
  locationLabel: string;
  locationValue: string;
  inviteeName: string;
  inviteeEmail: string;
  hostTimezone: string;
  inviteeTimezone: string;
  state: BookingRecord["state"];
  icalUid: string;
  calendarState: BookingRecord["calendarState"];
  meetingState: BookingRecord["meetingState"];
  meetingUrl: string | null;
  calendarProviderEventId: string | null;
  calendarProviderUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  cancelledReason: string | null;
  occurrenceId: string;
  occurrenceSequence: number;
  occurrenceStartAt: string;
  occurrenceEndAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  hostDate: string;
  occurrenceState: BookingOccurrence["state"];
  isCurrent: number;
};

type AnswerRow = { key: string; label: string; kind: string; valueJson: string };
type HistoryRow = BookingHistoryEntry;
type DeliveryRow = NoticeMetadata & { id: string; kind: BookingDelivery["kind"]; occurrenceId: string | null; payloadJson: string; state: BookingDelivery["state"]; suppressionReason: string | null; attempts: number; lastErrorCode: string | null; createdAt: string; updatedAt: string; succeededAt: string | null };
type AttendanceRow = { status: string; note: string; operatorId: string; markedAt: string };
type CalendarConflictRow = BookingCalendarConflict;
type BookingAnswerRow = AnswerRow & { bookingId: string };
type BookingHistoryRow = HistoryRow & { bookingId: string; messageJson: string | null };
type BookingDeliveryRow = DeliveryRow & { bookingId: string };
type BookingAttendanceRow = AttendanceRow & { bookingId: string };
type BookingCalendarConflictRow = CalendarConflictRow & { bookingId: string };

type BookingHydrationData = {
  answers: AnswerRow[];
  history: HistoryRow[];
  deliveries: DeliveryRow[];
  attendance?: AttendanceRow;
  calendarConflicts: CalendarConflictRow[];
};

/** Visits one person has at the same time. The seats of one group visit are one place, not a double one. The lower
 * bound on the start keeps the read to a day around each visit. */
async function besideOf(binding: D1Database, bookingIdsJson: string) {
  return (await binding.prepare(`SELECT own.id AS bookingId,other.id,other.invitee_name AS inviteeName,x.start_at AS startAt,x.end_at AS endAt
    FROM bookings own JOIN booking_occurrences o ON o.id=own.current_occurrence_id AND o.blocks_time=1
    JOIN booking_occurrences x ON x.is_current=1 AND x.blocks_time=1 AND x.start_at<o.end_at AND x.end_at>o.start_at
      AND x.start_at>strftime('%Y-%m-%dT%H:%M:%fZ',o.start_at,'-1 day') AND x.booking_id<>o.booking_id
    JOIN bookings other ON other.id=x.booking_id AND other.state IN ('confirmed','rescheduled')
    WHERE own.id IN (SELECT value FROM json_each(?)) AND own.state IN ('confirmed','rescheduled')
      AND ${personOfBooking("other.id")} IS ${personOfBooking("own.id")}
      AND NOT (other.event_type_id IS own.event_type_id AND x.start_at=o.start_at AND x.end_at=o.end_at
        AND EXISTS(SELECT 1 FROM event_types e WHERE e.id=own.event_type_id AND e.group_capacity IS NOT NULL))
    ORDER BY x.start_at,other.id`).bind(bookingIdsJson).all<{ bookingId: string; id: string; inviteeName: string; startAt: string; endAt: string }>()).results;
}

export async function hydrateOperatorBooking(binding: D1Database, row: OperatorBookingRow): Promise<BookingRecord> {
  const [booking] = await hydrateOperatorBookings(binding, [row]);
  return booking;
}

export async function hydrateOperatorBookings(binding: D1Database, rows: OperatorBookingRow[]): Promise<BookingRecord[]> {
  if (rows.length === 0) return [];
  const bookingIdsJson = JSON.stringify(rows.map((row) => row.id));
  const idSet = "IN (SELECT value FROM json_each(?))";
  const [answers, history, deliveries, attendance, calendarConflicts, presentations, policies, people, desk, double] = await Promise.all([
    binding.prepare(`SELECT booking_id AS bookingId, question_key AS key, question_label AS label, question_kind AS kind, value_json AS valueJson FROM booking_answers WHERE booking_id ${idSet} ORDER BY created_at`).bind(bookingIdsJson).all<BookingAnswerRow>(),
    binding.prepare(`SELECT booking_id AS bookingId, id, occurrence_id AS occurrenceId, action, actor_type AS actorType, actor_id AS actorId, previous_start_at AS previousStartAt, new_start_at AS newStartAt, reason, created_at AS createdAt, message_json AS messageJson FROM booking_history WHERE booking_id ${idSet} UNION ALL SELECT booking_id AS bookingId,id,occurrence_id AS occurrenceId,action,actor_type AS actorType,actor_id AS actorId,NULL AS previousStartAt,NULL AS newStartAt,reason,created_at AS createdAt,NULL AS messageJson FROM booking_request_history WHERE booking_id ${idSet}
      UNION ALL ${paymentHistory(idSet)} ORDER BY createdAt`).bind(bookingIdsJson,bookingIdsJson,bookingIdsJson,bookingIdsJson).all<BookingHistoryRow>(),
    binding.prepare(`SELECT ${noticeColumns}, booking_id AS bookingId, id, kind, occurrence_id AS occurrenceId, payload_json AS payloadJson, ${deliveryStatusColumns()}, attempts, last_error_code AS lastErrorCode, created_at AS createdAt, updated_at AS updatedAt, succeeded_at AS succeededAt FROM delivery_outbox d WHERE booking_id ${idSet} ORDER BY created_at`).bind(bookingIdsJson).all<BookingDeliveryRow>(),
    binding.prepare(`SELECT booking_id AS bookingId, status, note, marked_by_operator_id AS operatorId, marked_at AS markedAt FROM booking_attendance WHERE booking_id ${idSet}`).bind(bookingIdsJson).all<BookingAttendanceRow>(),
    binding.prepare(`SELECT booking_id AS bookingId, id, occurrence_id AS occurrenceId, provider_event_id AS providerEventId, provider_updated_at AS providerUpdatedAt, canonical_start_at AS canonicalStartAt, canonical_end_at AS canonicalEndAt, canonical_location AS canonicalLocation, external_start_at AS externalStartAt, external_end_at AS externalEndAt, external_location AS externalLocation, state, created_at AS createdAt FROM booking_calendar_conflicts WHERE booking_id ${idSet} ORDER BY created_at DESC`).bind(bookingIdsJson).all<BookingCalendarConflictRow>(),
    binding.prepare(`SELECT booking_id AS bookingId, locked_timezone AS lockedTimezone, browser_timezone AS browserTimezone FROM booking_presentation WHERE booking_id ${idSet}`).bind(bookingIdsJson).all<{ bookingId: string; lockedTimezone: string; browserTimezone: string | null }>(),
    binding.prepare(`SELECT b.id AS bookingId, p.locked_timezone AS lockedTimezone, p.reschedule_cutoff_minutes AS rescheduleCutoffMinutes, p.cancellation_cutoff_minutes AS cancellationCutoffMinutes, p.reschedule_cap AS maxInviteeReschedules, e.request_only AS requestOnly FROM bookings b JOIN event_types e ON e.id=b.event_type_id LEFT JOIN event_booking_policies p ON p.event_type_id=e.id WHERE b.id ${idSet} AND (p.event_type_id IS NOT NULL OR e.request_only=1)`).bind(bookingIdsJson).all<EventBookingPolicy & { bookingId: string; requestOnly: number }>(),
    binding.prepare(`SELECT x.booking_id AS bookingId, p.id, p.handle, p.name FROM booking_people x JOIN api_hosts p ON p.id=x.host_id WHERE x.booking_id ${idSet}`).bind(bookingIdsJson).all<PersonRef & { bookingId: string }>(),
    deskMoneyOf(binding, bookingIdsJson), besideOf(binding, bookingIdsJson),
  ]);
  const besideByBooking = groupByBookingId(double, row => without(row, "bookingId"));
  const deskByBooking = groupByBookingId(desk, row => without(row, "bookingId"));
  const personById = new Map(people.results.map(({ bookingId, ...person }) => [bookingId, { person }]));
  const requests = await binding.prepare(`SELECT booking_id AS bookingId,${requestColumns} FROM booking_reschedule_requests WHERE booking_id ${idSet} ORDER BY created_at`).bind(bookingIdsJson).all<RescheduleRequest & {bookingId:string}>();
  const requestById = new Map(requests.results.map(row=>[row.bookingId,normalizeRequest(row)]));
  const policyById = new Map(policies.results.map(({ bookingId, requestOnly, ...policy }) => [bookingId, { policy, requestOnly: requestOnly === 1 }]));
  const presentationById = new Map(presentations.results.map(row => [row.bookingId, row]));
  const answersByBooking = groupByBookingId(answers.results, (row) => ({ key: row.key, label: row.label, kind: row.kind, valueJson: row.valueJson }));
  const historyByBooking = groupByBookingId(history.results, (row) => ({ id: row.id, occurrenceId: row.occurrenceId, action: row.action, actorType: row.actorType, actorId: row.actorId, previousStartAt: row.previousStartAt, newStartAt: row.newStartAt, reason: row.reason, createdAt: row.createdAt, ...(row.messageJson ? { message: JSON.parse(row.messageJson) as BookingHistoryEntry["message"] } : {}) }));
  const deliveriesByBooking = groupByBookingId(deliveries.results, (row) => row);
  const attendanceByBooking = groupByBookingId(attendance.results, (row) => ({ status: row.status, note: row.note, operatorId: row.operatorId, markedAt: row.markedAt }));
  const conflictsByBooking = groupByBookingId(calendarConflicts.results, (row) => ({ id: row.id, occurrenceId: row.occurrenceId, providerEventId: row.providerEventId, providerUpdatedAt: row.providerUpdatedAt, canonicalStartAt: row.canonicalStartAt, canonicalEndAt: row.canonicalEndAt, canonicalLocation: row.canonicalLocation, externalStartAt: row.externalStartAt, externalEndAt: row.externalEndAt, externalLocation: row.externalLocation, state: row.state, createdAt: row.createdAt }));
  const hydrated = rows.map((row) => ({ ...toBookingRecord(row, {
    answers: answersByBooking.get(row.id) ?? [],
    history: historyByBooking.get(row.id) ?? [],
    deliveries: deliveriesByBooking.get(row.id) ?? [],
    attendance: attendanceByBooking.get(row.id)?.[0],
    calendarConflicts: conflictsByBooking.get(row.id) ?? [],
  }), ...personById.get(row.id), ...(besideByBooking.has(row.id) ? { beside: besideByBooking.get(row.id) } : {}),...(deskByBooking.has(row.id) ? { deskMoney: deskByBooking.get(row.id) } : {}),...(policyById.has(row.id) ? { changePolicy: evaluateChangePolicy({ ...policyById.get(row.id), startAt: row.occurrenceStartAt, now: new Date(), successfulInviteeReschedules: (historyByBooking.get(row.id) ?? []).filter(entry => entry.action === "rescheduled" && entry.actorType === "invitee").length, inherited: defaultInheritedChangePolicyWindows }) } : {}), ...(presentationById.has(row.id) ? { lockedTimezone: presentationById.get(row.id)!.lockedTimezone, browserTimezone: presentationById.get(row.id)!.browserTimezone } : {}) }));
  return hydrated.map(booking => {
    const request=requestById.get(booking.id);
    if (!request) return booking;
    const open=!request.archiveHistorical && request.state==='open' && request.expiresAt>new Date().toISOString();
    return {...booking,rescheduleRequest:request,...(open && booking.changePolicy ? {changePolicy:{...booking.changePolicy,rescheduleAllowed:true,cancellationAllowed:true,rescheduleReason:null,cancellationReason:null}}:{})};
  });
}

function toBookingRecord(row: OperatorBookingRow, data: BookingHydrationData): BookingRecord {
  const [restSince] = row.state === "cancelled" ? [] : data.deliveries
    .filter(delivery => delivery.occurrenceId === row.occurrenceId && delivery.lastErrorCode === remindersResting).map(delivery => delivery.updatedAt).sort();
  // Event edits preserve the creation snapshot; the current occurrence owns its verified duration.
  return {
    ...(restSince ? { remindersRestSince: restSince } : {}),
    attribution: JSON.parse(row.attributionJson), postBookingRedirectUrl: row.postBookingRedirectUrl,
    imported: row.imported, id: row.id, eventTypeId: row.eventTypeId, eventSlug: row.eventSlug, eventTitle: row.eventTitle, durationMinutes: (Date.parse(row.occurrenceEndAt) - Date.parse(row.occurrenceStartAt)) / 60_000, locationType: row.locationType, locationLabel: row.locationLabel, locationValue: row.locationValue,
    inviteeName: row.inviteeName, inviteeEmail: row.inviteeEmail, hostTimezone: row.hostTimezone, inviteeTimezone: row.inviteeTimezone, state: row.state, icalUid: row.icalUid, calendarState: row.calendarState, meetingState: row.meetingState, meetingUrl: row.meetingUrl, calendarProviderEventId: row.calendarProviderEventId, calendarProviderUpdatedAt: row.calendarProviderUpdatedAt,
    createdAt: row.createdAt, updatedAt: row.updatedAt, cancelledAt: row.cancelledAt, cancelledReason: row.cancelledReason,
    occurrence: { id: row.occurrenceId, sequence: row.occurrenceSequence, startAt: row.occurrenceStartAt, endAt: row.occurrenceEndAt, occupiedStartAt: row.occupiedStartAt, occupiedEndAt: row.occupiedEndAt, hostDate: row.hostDate, state: row.occurrenceState, isCurrent: Boolean(row.isCurrent) },
    answers: data.answers.map((answer) => ({ key: answer.key, label: answer.label, kind: answer.kind, value: JSON.parse(answer.valueJson) as string | string[] })),
    history: data.history,
    deliveries: data.deliveries.map(toOperatorDelivery),
    attendance: data.attendance ? { status: data.attendance.status as "attended" | "no_show", note: data.attendance.note, operatorId: data.attendance.operatorId, markedAt: data.attendance.markedAt } : null,
    calendarConflicts: data.calendarConflicts,
  };
}

function groupByBookingId<T extends { bookingId: string }, Value>(rows: T[], valueFor: (row: T) => Value) {
  const grouped = new Map<string, Value[]>();
  for (const row of rows) {
    const values = grouped.get(row.bookingId) ?? [];
    values.push(valueFor(row));
    grouped.set(row.bookingId, values);
  }
  return grouped;
}

function toOperatorDelivery(row: DeliveryRow): BookingDelivery {
  const delivery: BookingDelivery = { id: row.id, kind: row.kind, occurrenceId: row.occurrenceId, state: row.state, attempts: row.attempts, lastErrorCode: row.lastErrorCode, createdAt: row.createdAt, succeededAt: row.suppressionReason ? null : row.succeededAt };
  if (row.kind !== "mail_send" && row.kind !== "reminder") return delivery;
  const payload = JSON.parse(row.payloadJson) as Record<string, unknown>;
  if (row.suppressionReason) delivery.suppressionReason = row.suppressionReason;
  delivery.recipientRole = row.recipientRole;
  delivery.noticeKind = row.noticeKind;
  if (payload.confirmationSuppressed === true) delivery.confirmationSuppressed = true;
  if (typeof payload.to !== "string" || typeof payload.subject !== "string" || typeof payload.text !== "string") return delivery;
  return { ...delivery, email: { to: payload.to, subject: payload.subject, text: payload.text.replace(/https?:\/\/[^\s]+\/manage\/[^\s]+/gu, "[private manage link]") } };
}

/** PAY-001 and PAY-003: the first payment and every later money movement join the booking's history (BOOK-010),
 * each with its actor, amount, outcome, reason and Stripe reference. Dial's automatic policy reads as the system. */
function paymentHistory(idSet: string) {
  const reference = (column: string) => `CASE WHEN ${column} IS NOT NULL THEN ' · Stripe ' || ${column} ELSE '' END`;
  const amount = "CASE currency WHEN 'usd' THEN printf('$%.2f USD', amount_cents / 100.0) ELSE printf('%.2f %s', amount_cents / 100.0, upper(currency)) END";
  return `SELECT booking_id AS bookingId, id, NULL AS occurrenceId, 'payment_received' AS action, 'invitee' AS actorType, NULL AS actorId, NULL AS previousStartAt, NULL AS newStartAt,
      CASE kind WHEN 'deposit' THEN 'Deposit ' ELSE 'Payment ' END || ${amount} || ${reference("COALESCE(payment_intent_id, checkout_session_id)")} AS reason, paid_at AS createdAt, NULL AS messageJson FROM booking_payments WHERE booking_id ${idSet}
    UNION ALL SELECT booking_id AS bookingId, id, NULL AS occurrenceId, 'payment_' || kind AS action, CASE actor_type WHEN 'policy' THEN 'system' ELSE actor_type END AS actorType, actor_id AS actorId, NULL AS previousStartAt, NULL AS newStartAt,
      ${amount} || printf(' %s · %s', status, reason) || CASE WHEN failure_code IS NOT NULL THEN ' · ' || failure_code ELSE '' END || ${reference("processor_ref")} AS reason, created_at AS createdAt, NULL AS messageJson FROM payment_movements WHERE booking_id ${idSet}`;
}

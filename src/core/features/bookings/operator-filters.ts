import { nativeHostBooking } from "./delegation";
import { personOfBooking, type PersonFilter } from "../../shared/people-sql";
import { messageSearchSql } from "./messages";
import type { BookingRecord } from "./types";
import { bookingPaymentStateSql, type BookingPaymentState } from "./payment-state-filter";
import { foldBookingSearch } from "./search/case-fold.mjs";
import { setAsideSql } from "../../shared/set-aside-mail";
import { noAddressSql } from "../../shared/no-address";

/** Part of an address finds it. The reference of a client without one is found whole, or everyone would match "no". */
const addressMatchesSql = (column: string) => `CASE WHEN ${noAddressSql(column)} THEN ${column}=? ELSE instr(CAST(${column} AS BLOB), CAST(? AS BLOB)) > 0 END`;

export type OperatorBookingFilters = {
  nativeHostOnly?: boolean;
  person?: PersonFilter;
  paymentState?: BookingPaymentState;
  attendance?: "attended" | "no_show" | "unmarked";
  state?: BookingRecord["state"];
  rescheduleRequest?: "open" | "picked" | "expired" | "cancelled";
  time?: "future" | "past";
  eventTypeId?: string;
  from?: string;
  to?: string;
  order?: "created";
  limit?: number;
  offset?: number;
  deliveryFailed?: boolean;
  /** Part of a name or email address, or the whole reference of a message. */
  query?: string;
  /** The same search read as a phone number, in its stored form. */
  phone?: string;
  /** A drill-through from the scheduling report: exactly the bookings one figure counts. */
  ids?: string[];
};

export function operatorBookingWhere(filters: OperatorBookingFilters, now: string) {
  const clauses = ["b.current_occurrence_id = o.id"];
  const values: unknown[] = [];
  if (filters.nativeHostOnly) clauses.push(nativeHostBooking);
  if (filters.person !== undefined) { clauses.push(`${personOfBooking("b.id")} IS ?`); values.push(filters.person); }
  if (filters.paymentState) { clauses.push(`(${bookingPaymentStateSql}) = ?`); values.push(filters.paymentState); }
  if (filters.attendance === "unmarked") clauses.push("NOT EXISTS(SELECT 1 FROM booking_attendance a WHERE a.booking_id=b.id)");
  else if (filters.attendance) { clauses.push("EXISTS(SELECT 1 FROM booking_attendance a WHERE a.booking_id=b.id AND a.status=?)"); values.push(filters.attendance); }
  if (filters.rescheduleRequest) { clauses.push("EXISTS(SELECT 1 FROM booking_reschedule_requests rr WHERE rr.booking_id=b.id AND rr.state=?)"); values.push(filters.rescheduleRequest); }
  if (filters.state) { clauses.push("b.state = ?"); values.push(filters.state); }
  if (filters.time === "future") { clauses.push("o.start_at >= ?"); values.push(now); }
  if (filters.time === "past") { clauses.push("o.start_at < ?"); values.push(now); }
  if (filters.eventTypeId) { clauses.push("b.event_type_id = ?"); values.push(filters.eventTypeId); }
  if (filters.from) { clauses.push("o.start_at >= ?"); values.push(filters.from); }
  if (filters.to) { clauses.push("o.start_at <= ?"); values.push(filters.to); }
  if (filters.deliveryFailed !== undefined) clauses.push(`${filters.deliveryFailed ? "" : "NOT "}EXISTS (SELECT 1 FROM delivery_outbox d
    WHERE d.booking_id = b.id AND d.state = 'failed' AND COALESCE(d.last_error_code, '') NOT IN ${setAsideSql})`);
  if (filters.ids) { clauses.push("b.id IN (SELECT value FROM json_each(?))"); values.push(JSON.stringify(filters.ids)); }
  if (filters.query) {
    const folded = foldBookingSearch(filters.query);
    clauses.push(`(instr(CAST(b.invitee_name_folded AS BLOB), CAST(? AS BLOB)) > 0 OR ${addressMatchesSql("b.invitee_email_folded")}
      OR ${messageSearchSql}${filters.phone ? ` OR (b.location_type='invitee_phone' AND b.location_value=?)
      OR EXISTS (SELECT 1 FROM booking_answers a WHERE a.booking_id=b.id AND a.question_kind='phone' AND a.value_json=json_quote(?))` : ""})`);
    values.push(folded, folded, folded, filters.query, filters.query, filters.query, ...(filters.phone ? [filters.phone, filters.phone] : []));
  }
  return { clause: clauses.join(" AND "), values };
}

/** Keep ordering identical across the list and export, including ties. */
export function operatorBookingOrder(filters: OperatorBookingFilters) {
  return filters.order === "created" ? "b.created_at DESC, b.id DESC" : "o.start_at, b.id";
}

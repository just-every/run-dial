import { calendarOf, personOfEvent, type CalendarOf } from "../../shared/people-sql";
import type { InternalClaim } from "./engine";
/** Only live tentative requests occupy time. Expired holds release immediately, independently of mail dispatch. */
export function approvalHoldPredicate(of: CalendarOf, startAt: string, endAt: string, exceptId?: string) {
    const calendar = calendarOf(of);
    return { sql: `NOT EXISTS(SELECT 1 FROM booking_approval_requests a WHERE a.state='pending' AND a.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND a.occupied_start_at<? AND a.occupied_end_at>? AND (? IS NULL OR a.id<>?) AND ${personOfEvent("a.event_type_id")} IS ${calendar.sql})`, params: [endAt, startAt, exceptId ?? null, exceptId ?? null, calendar.param] };
}
export async function activeApprovalIntervals(db: D1Database, eventId: string, startAt: string, endAt: string, exceptBookingId?: string): Promise<InternalClaim[]> {
    return (await db.prepare(`SELECT occupied_start_at AS startAt,occupied_end_at AS endAt,host_date AS hostDate,start_at AS bookingStartAt,end_at AS bookingEndAt FROM booking_approval_requests a
      WHERE state='pending' AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND occupied_start_at<? AND occupied_end_at>? AND (? IS NULL OR booking_id<>?)
        AND ${personOfEvent("a.event_type_id")} IS ${personOfEvent("?")}`).bind(endAt, startAt, exceptBookingId ?? null, exceptBookingId ?? null, eventId).all<InternalClaim>()).results;
}

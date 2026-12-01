import { CollectiveRepository } from "../teams";
import type { CollectiveBusy } from "./collective";
import { groupConfigurationIssue } from "../group-events";
import type { EventTypeRecord } from "../event-types";
import { activeApprovalIntervals } from "./approval-holds";
import type { BusyInterval, InternalClaim } from "./engine";
import { BookingLimits } from "./booking-limits";
import { activeHoldIntervals } from "../payments";

/** Database reads required by availability; calendar reads stay in the adapter. */
export class AvailabilityRepository {
  readonly collective: CollectiveRepository;
  constructor(private readonly binding: D1Database) { this.collective = new CollectiveRepository(binding); }

  async listCollectiveBusy(hostIds: string[], startAt: string, endAt: string, excludedBookingId?: string) {
    const result = await this.binding.prepare(`SELECT assigned.host_id AS hostId, occurrence.occupied_start_at AS startAt, occurrence.occupied_end_at AS endAt
      FROM json_each(?) selected JOIN collective_booking_hosts assigned ON assigned.host_id = selected.value
      JOIN bookings booking ON booking.id = assigned.booking_id
      JOIN booking_occurrences occurrence ON occurrence.id = booking.current_occurrence_id
      WHERE occurrence.is_current = 1 AND occurrence.blocks_time = 1 AND booking.state IN ('confirmed', 'rescheduled')
        AND occurrence.occupied_start_at < ? AND occurrence.occupied_end_at > ?
        AND booking.id IS NOT ?`).bind(JSON.stringify(hostIds), endAt, startAt, excludedBookingId ?? null).all<CollectiveBusy>();
    return result.results;
  }

  async collectiveDayCounts(eventId: string, from: string, through: string, excludedBookingId?: string) {
    const result = await this.binding.prepare(`SELECT occurrence.host_date AS hostDate, count(*) AS count
      FROM bookings booking JOIN booking_occurrences occurrence ON occurrence.id = booking.current_occurrence_id
      WHERE booking.event_type_id = ? AND booking.id IS NOT ? AND booking.state IN ('confirmed', 'rescheduled')
        AND occurrence.is_current = 1 AND occurrence.blocks_time = 1 AND occurrence.host_date BETWEEN ? AND ?
      GROUP BY occurrence.host_date`).bind(eventId, excludedBookingId ?? null, from, through).all<{ hostDate: string; count: number }>();
    return new Map(result.results.map(({ hostDate, count }) => [hostDate, count]));
  }
  async groupConfigurationIssue(event: EventTypeRecord) { return groupConfigurationIssue(this.binding, event, event.id); }

  async limitsForRange(eventId: string, zone: string, date: string, days: number, excludedBookingId?: string, inviteeEmail?: string) {
    if (excludedBookingId && !inviteeEmail) inviteeEmail = (await this.binding.prepare("SELECT invitee_email AS email FROM bookings WHERE id=?").bind(excludedBookingId).first<{ email: string }>())?.email;
    return new BookingLimits(this.binding).forRange(eventId, zone, date, days, excludedBookingId, inviteeEmail);
  }

  async listInternalClaims(startAt: string, endAt: string, excludedBookingId?: string, capHostDates: string[] = [], excludedLinkId?: string): Promise<InternalClaim[]> {
    // Persisted host dates also govern the atomic cap after profile-zone changes.
    const capDates = [...new Set(capHostDates)];
    const dateClause = capDates.length ? ` OR occurrence.host_date IN (${capDates.map(() => "?").join(", ")})` : "";
    const result = await this.binding
      .prepare(
        `SELECT occurrence.occupied_start_at AS startAt, occurrence.occupied_end_at AS endAt, occurrence.host_date AS hostDate,
                occurrence.start_at AS bookingStartAt, occurrence.end_at AS bookingEndAt, booking.event_type_id AS eventTypeId
         FROM booking_occurrences occurrence
         JOIN bookings booking ON booking.id = occurrence.booking_id
         WHERE occurrence.is_current = 1 AND occurrence.blocks_time = 1
           AND booking.state IN ('confirmed', 'rescheduled')
           AND NOT EXISTS (SELECT 1 FROM collective_booking_hosts assigned WHERE assigned.booking_id = booking.id)
           AND ((occurrence.occupied_start_at < ?
           AND occurrence.occupied_end_at > ?)${dateClause})
           AND (? IS NULL OR booking.id <> ?)`,
      )
      .bind(endAt, startAt, ...capDates, excludedBookingId ?? null, excludedBookingId ?? null)
      .all<InternalClaim>();
    const holds=await this.binding.prepare(`SELECT '' AS hostDate,json_extract(s.value,'$.occupiedStartAt') AS startAt,json_extract(s.value,'$.occupiedEndAt') AS endAt
      FROM booking_links l JOIN booking_link_tokens t ON t.link_id=l.id,json_each(l.offered_slots_json) s
      WHERE l.consumed_at IS NULL AND l.revoked_at IS NULL AND l.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND l.hold_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND json_extract(s.value,'$.occupiedStartAt')<? AND json_extract(s.value,'$.occupiedEndAt')>? AND (? IS NULL OR l.id<>?)`).bind(endAt,startAt,excludedLinkId ?? null,excludedLinkId ?? null).all<InternalClaim>();
    // An active payment hold (PAY-001) occupies its slot until Dial releases it.
    return [...result.results,...holds.results,...await activeHoldIntervals(this.binding,startAt,endAt,excludedBookingId),...await activeApprovalIntervals(this.binding,startAt,endAt,excludedBookingId)];
  }

  /** Where Dial's own managed events sat when a busy read was observed: each booking's last confirmed placement (an
   * upsert the provider accepted) not yet confirmed removed or moved by then. A destination calendar that is also a
   * conflict calendar returns these events as busy time; they are Dial bookings, which internal claims already cover. */
  async listOwnCalendarEvents(startAt: string, endAt: string, observedAt: string): Promise<BusyInterval[]> {
    const result = await this.binding
      .prepare(
        `SELECT DISTINCT occurrence.start_at AS startAt, occurrence.end_at AS endAt
         FROM booking_occurrences occurrence
         JOIN delivery_outbox placed ON placed.occurrence_id = occurrence.id AND placed.kind = 'calendar_upsert'
         JOIN delivery_attempts placement ON placement.outbox_id = placed.id AND placement.outcome = 'succeeded'
           AND placement.provider_message_id IS NOT NULL AND placement.attempted_at <= ?
         WHERE occurrence.start_at < ? AND occurrence.end_at > ?
           AND NOT EXISTS (
             SELECT 1 FROM delivery_outbox later JOIN delivery_attempts moved ON moved.outbox_id = later.id
             WHERE later.booking_id = occurrence.booking_id AND later.kind = 'calendar_upsert' AND later.occurrence_id <> occurrence.id
               AND moved.outcome = 'succeeded' AND moved.provider_message_id IS NOT NULL
               AND moved.attempted_at > placement.attempted_at AND moved.attempted_at <= ?)
           AND NOT EXISTS (
             SELECT 1 FROM delivery_outbox removal JOIN delivery_attempts removed ON removed.outbox_id = removal.id
             WHERE removal.booking_id = occurrence.booking_id AND removal.kind = 'calendar_cancel' AND removed.outcome = 'succeeded'
               AND removed.attempted_at >= placement.attempted_at AND removed.attempted_at <= ?)`,
      )
      .bind(observedAt, endAt, startAt, observedAt, observedAt)
      .all<BusyInterval>();
    return result.results;
  }
}

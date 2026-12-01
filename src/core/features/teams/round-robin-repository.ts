import type { EventTypeRecord, AvailabilityWindowInput } from "../event-types";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { nowIso } from "../../shared/ids";
import type { RoundRobinSettings } from "./round-robin-settings";

export const roundRobinConfigMessage = "Round-robin requires at least two calendar-free hosts and immediate, free booking with a calendar-free location. Set up the pool before publishing.";

const supportedEvent = (event: string) => `
  ${event}.calendar_free_host_id IS NOT NULL AND ${event}.group_capacity IS NULL
  AND ${event}.request_only=0 AND ${event}.approval_required=0
  AND ${event}.location_type<>'google_meet'
  AND NOT EXISTS (SELECT 1 FROM json_each(${event}.locations_json) WHERE json_extract(value,'$.type')='google_meet')
  AND NOT EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id=${event}.id)
  AND NOT EXISTS (SELECT 1 FROM event_type_payment_terms WHERE event_type_id=${event}.id
    AND (deposit_kind<>'none' OR late_cancel_fee_cents>0 OR no_show_fee_cents>0))
  AND NOT EXISTS (SELECT 1 FROM booking_links WHERE event_type_id=${event}.id AND revoked_at IS NULL AND consumed_at IS NULL
    AND expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export type RoundRobinHost = RoundRobinSettings["hosts"][number] & {
  timezone: string;
  windowsJson: string;
  count: number;
  lastBooked: string | null;
};

export type RoundRobinAssignment = {
  sequence: number;
  windowsJson: string;
  publicHostId: string;
  reason: string;
};

export class RoundRobinRepository {
  constructor(private readonly db: D1Database) {}

  async save(eventId: string, settings: RoundRobinSettings | null) {
    const json = settings ? JSON.stringify(settings) : null;
    return this.db.prepare(`UPDATE event_types AS e
      SET round_robin_json=?, alternative_requests_enabled=CASE WHEN ? IS NULL THEN alternative_requests_enabled ELSE 0 END, updated_at=${nextEventTimestampSql}
      WHERE e.id=?
        AND (e.round_robin_json IS NOT NULL AND ? IS NOT NULL OR
          (e.status='draft' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.event_type_id=e.id)))
        AND (? IS NULL OR (${supportedEvent("e")}
          AND (SELECT count(*) FROM calendar_free_hosts h
            WHERE h.id IN (SELECT json_extract(value,'$.hostId') FROM json_each(?, '$.hosts')))=?))
      RETURNING id`).bind(json, json, nowIso(), eventId, json, json, json, settings?.hosts.length ?? 0).first<{ id: string }>();
  }

  async snapshot(event: EventTypeRecord, now: Date) {
    const from = new Date(now.getTime() - 30 * 86400_000).toISOString();
    const result = await this.db.prepare(`
      SELECT e.round_robin_sequence AS sequence, h.id AS hostId, h.timezone, s.windows_json AS windowsJson,
        (SELECT count(*) FROM bookings b WHERE b.event_type_id=e.id AND b.calendar_free_host_id=h.id AND b.created_at>=?) AS count,
        (SELECT max(b.created_at) FROM bookings b WHERE b.event_type_id=e.id AND b.calendar_free_host_id=h.id) AS lastBooked
      FROM event_types e JOIN json_each(e.round_robin_json, '$.hosts') member
      JOIN calendar_free_hosts h ON h.id=json_extract(member.value,'$.hostId')
      JOIN availability_schedules s ON s.id=h.schedule_id
      WHERE e.id=? AND e.updated_at=? AND ${supportedEvent("e")}
    `).bind(from, event.id, event.updatedAt).all<Omit<RoundRobinHost, "priority" | "weight"> & { sequence: number }>();
    if (result.results.length !== event.roundRobin?.hosts.length) return undefined;
    const rows = new Map(result.results.map(row => [row.hostId, row]));
    return { sequence: result.results[0].sequence, hosts: event.roundRobin.hosts.map(member => ({ ...rows.get(member.hostId)!, ...member })) };
  }

  async assignedHost(bookingId: string, eventId: string) {
    return this.db.prepare(`
      SELECT h.id AS hostId, h.timezone, s.windows_json AS windowsJson FROM bookings b
      JOIN calendar_free_hosts h ON h.id=b.calendar_free_host_id
      JOIN availability_schedules s ON s.id=h.schedule_id
      WHERE b.id=? AND b.event_type_id=? AND b.round_robin_public_host_id IS NOT NULL
    `).bind(bookingId, eventId).first<{ hostId: string; timezone: string; windowsJson: string }>();
  }
}

export function forRoundRobinHost<T extends EventTypeRecord>(event: T, host: { hostId: string; windowsJson: string }): T {
  return { ...event, calendarFreeHostId: host.hostId, availability: JSON.parse(host.windowsJson) as AvailabilityWindowInput[] };
}

export function roundRobinClaimPredicate(event: EventTypeRecord, assignment: RoundRobinAssignment, timezone: string) {
  return {
    sql: `EXISTS (SELECT 1 FROM event_types e
      JOIN json_each(e.round_robin_json, '$.hosts') member
      JOIN calendar_free_hosts h ON h.id=json_extract(member.value,'$.hostId')
      JOIN availability_schedules s ON s.id=h.schedule_id
      WHERE e.id=? AND e.status='published' AND e.updated_at=? AND e.round_robin_sequence=?
        AND e.calendar_free_host_id=? AND h.id=? AND h.timezone=? AND s.windows_json=? AND ${supportedEvent("e")})`,
    params: [event.id, event.updatedAt, assignment.sequence, assignment.publicHostId, event.calendarFreeHostId, timezone, assignment.windowsJson],
  };
}

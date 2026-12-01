import type { EventTypeRecord } from "../event-types";
import { offeredLocations } from "../event-types/client";

const fixedLocations = new Set(["fixed_link", "phone", "in_person", "custom"]);

export function weeklyEventRestrictions(eventId: string) {
  return {
    sql: `NOT EXISTS (SELECT 1 FROM calendar_connections WHERE status<>'disconnected')
      AND NOT EXISTS (SELECT 1 FROM event_types WHERE id=? AND (calendar_free_host_id IS NOT NULL OR approval_required=1 OR guest_limit>0))
      AND NOT EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id=?)
      AND NOT EXISTS (SELECT 1 FROM event_type_payment_terms WHERE event_type_id=? AND (deposit_kind<>'none' OR late_cancel_fee_cents>0 OR no_show_fee_cents>0))
      AND NOT EXISTS (SELECT 1 FROM team_event_types WHERE event_type_id=?)`,
    params: [eventId, eventId, eventId, eventId],
  };
}

export async function supportsWeeklySeries(db: D1Database, event: EventTypeRecord) {
  const locations = offeredLocations(event);
  const durations = event.durationOptionsMinutes ?? [event.durationMinutes];
  if (event.requestOnly || event.groupCapacity != null || durations.length !== 1 || durations[0] !== event.durationMinutes
    || locations.length !== 1 || !fixedLocations.has(locations[0].type)) return false;
  const restrictions = weeklyEventRestrictions(event.id);
  return Boolean(await db.prepare(`SELECT 1 WHERE ${restrictions.sql}`).bind(...restrictions.params).first());
}

import { refusal } from "./refusals";
import { transferredEvents } from "../core/features/bookings/delegation";
import { transferredEvent, type PersonRef } from "../core/shared/people-sql";

export async function requireNativeTargets(db: D1Database, events: { id: string }[]) {
  const transferred = await transferredEvents(db);
  if (events.some(event => transferred.has(event.id))) throw refusal("not_found");
}

/** Whether an event is this person's own; null is the first person. A transferred event is nobody's here. */
export async function theirEvents(db: D1Database, whose: PersonRef | null) {
  const { results } = await db.prepare("SELECT x.event_type_id AS event,CASE WHEN p.handle IS NULL THEN '' ELSE p.id END AS owner FROM api_event_hosts x JOIN api_hosts p ON p.id=x.host_id")
    .all<{ event: string; owner: string }>();
  const owners = new Map(results.map(row => [row.event, row.owner]));
  return (event: string | null) => (owners.get(event ?? "") ?? null) === (whose?.id ?? null);
}

// A transfer removes the event and its dependent records from the default host.
// Check before exposing a summary or an old receipt as well as before execution.
// The product handles missing records (including completed deletes) separately.
export async function checkSchedulingTarget(db: D1Database, name: string, args: Record<string, unknown>) {
  const refuse = () => { throw refusal("not_found"); };
  const checkEvent = async (id: unknown) => {
    if (typeof id === "string" && await db.prepare(`SELECT 1 WHERE ${transferredEvent("?")}`).bind(id).first()) refuse();
  };
  if (name === "dial.availability.save_closures" || (name === "dial.availability.save_limits" && args.scope === "host")) {
    if ((await transferredEvents(db)).size) refuse();
  }
  if (name === "dial.availability.get_limits" || name === "dial.availability.save_limits") await checkEvent(args.scope);
  if (name === "dial.availability.choose_event_hours") await checkEvent((args.hours as { startFrom?: string })?.startFrom);
  if (typeof args.id !== "string") return;
  if (name.startsWith("dial.event.") || name.startsWith("dial.payments.price_") || name.startsWith("dial.payments.terms_") ||
     name === "dial.availability.diagnose" || name === "dial.availability.choose_event_hours")
    return checkEvent(args.id);
  const table = name.startsWith("dial.polls.") ? "meeting_polls"
    : name.startsWith("dial.booking_links.") ? "booking_links"
    : name.startsWith("dial.custom_fields.") && args.entity === "booking" ? "bookings"
    : name === "dial.requests.read" || (name.startsWith("dial.custom_fields.") && args.entity === "availabilityRequest") ? "availability_requests"
    : ["dial.bookings.read", "dial.bookings.calendar_deletion_status", "dial.payments.booking_money", "dial.delivery.list"].includes(name) ? "bookings"
    : undefined;
  if (table && await db.prepare(`SELECT 1 FROM ${table} t WHERE t.id=? AND ${transferredEvent("t.event_type_id")}`).bind(args.id).first()) refuse();
}

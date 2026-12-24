import type { BookingMessage } from "./messages";
import { personOfEvent, transferredEvent } from "../../shared/people-sql";
import type { BookingRecord } from "./types";

// Only the signed door supplies this argument. Never take it from an HTTP body.
// The operation links native system history to the door's agent, sponsor and approvals.
// The invitee and hosts are told as for an operator's own change, unless the call chose `silent`.
// `message` names the request this came from. The history keeps it for the owner; no mail carries it.
// A booking moved in without its event type has none to name.
// `standing` is the owner's lasting yes this change runs on. Taking it back, or a Stop, first refuses the write and its mail.
// `pastClientLimit`: the owner said yes to this change although the client's own time to make it has ended.
// `agreed`: the host agreed this time with the client, which an event open for requests only is booked by.
export type BookingDelegation = { operationId: string; eventId: string | null; operatorId: string; silent?: boolean; message?: BookingMessage;
  pastClientLimit?: true; agreed?: boolean; standing?: { sql: string; values: readonly string[] } };
export function historyActor(operatorId: string, delegation?: BookingDelegation) {
  return delegation ? ["system", "agent:" + delegation.operationId] : ["operator", operatorId];
}

// Transfers to an API partition are explicit rows. Returning an event to the native host removes its row.
// Another person's events are native too: they have a page and a calendar of their own here.
export const nativeHostBooking = `NOT ${transferredEvent("b.event_type_id")}`;

export async function transferredEvents(db: D1Database) {
  const rows = await db.prepare("SELECT x.event_type_id AS id FROM api_event_hosts x JOIN api_hosts p ON p.id=x.host_id WHERE p.handle IS NULL").all<{ id: string }>();
  return new Set(rows.results.map(row => row.id));
}

export function nativeEvent(db: D1Database, id: string) {
  return db.prepare(`SELECT id FROM event_types WHERE id=? AND NOT ${transferredEvent("event_types.id")}`).bind(id).first();
}
export function nativeBooking(db: D1Database, id: string) {
  return db.prepare(`SELECT id FROM bookings b WHERE b.id=? AND ${nativeHostBooking}`).bind(id).first();
}

// The connected calendar is the first person's.
const connectedCalendar = `(${personOfEvent("e.id")} IS NULL AND EXISTS (SELECT 1 FROM calendar_connections WHERE status<>'disconnected'))`;
const eventWorkflow = "EXISTS (SELECT 1 FROM workflow_rules WHERE event_type_id=e.id AND enabled=1 AND removed_at IS NULL)";
const eventWebhook = `EXISTS (SELECT 1 FROM webhook_subscriptions s, json_each(s.events_json) j
      WHERE s.enabled=1 AND s.secret_ciphertext IS NOT NULL AND j.value=?
      AND (s.scope='workspace' OR (s.scope='host' AND s.scope_id=COALESCE(${personOfEvent("e.id")},(SELECT id FROM host_profiles WHERE singleton_key='default')))
        OR (s.scope='team' AND EXISTS (SELECT 1 FROM team_event_types WHERE team_id=s.scope_id AND event_type_id=e.id))))`;

type DelegatedAction = "created" | "rescheduled" | "canceled" | "attendance" | "no-show";

/** Names the follow-on work that made the guard below refuse, so a caller is not sent looking for another time. */
export async function delegatedObligation(db: D1Database, eventId: string, action: DelegatedAction) {
  const slot = action === "created" || action === "rescheduled";
  return db.prepare(`SELECT CASE ${slot ? `WHEN ${connectedCalendar} THEN 'calendar'` : ""}
    WHEN ${eventWebhook} THEN 'webhook' ${action === "created" ? `WHEN ${eventWorkflow} THEN 'workflow'` : ""} END AS kind
    FROM event_types e WHERE e.id=?`).bind(`booking.${action}.v1`, eventId).first<"calendar" | "webhook" | "workflow" | null>("kind");
}

// Recheck at the winning statement, including transfers during a busy read.
// A record-only action cannot start a workflow, webhook, calendar or payment.
// `leaving`: the booking goes to another person's event, so this one gives no slot and may already be closed.
export function delegatedGuard(grant: BookingDelegation | undefined,
  action: DelegatedAction, booking?: BookingRecord, leaving = false) {
  if (!grant) return { sql: "1", params: [] };
  const mark = action === "attendance" || action === "no-show";
  const slot = !leaving && (action === "created" || action === "rescheduled");
  const clauses = [
    "e.id IS ?",
    "EXISTS (SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)",
    `NOT ${transferredEvent("e.id")}`,
    "EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role='owner')",
    `NOT ${eventWebhook}`,
  ];
  const params: (string | null)[] = [grant.eventId, grant.operatorId, `booking.${action}.v1`];
  if (slot) clauses.push(`e.status='published' ${grant.agreed ? "" : "AND e.request_only=0"} AND e.approval_required=0`,
    `NOT ${connectedCalendar}`,
    "NOT EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id=e.id)",
    "NOT EXISTS (SELECT 1 FROM event_type_payment_terms WHERE event_type_id=e.id AND (late_cancel_fee_cents>0 OR no_show_fee_cents>0))");
  if (action === "created") clauses.push(`NOT ${eventWorkflow}`);
  if (grant.standing) {
    clauses.push(grant.standing.sql);
    params.push(...grant.standing.values);
  }
  if (booking) {
    clauses.push(`EXISTS (SELECT 1 FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
      WHERE b.id=? AND b.event_type_id IS e.id AND (e.id IS NOT NULL OR b.imported=1) AND o.id=? AND b.state<>'cancelled'
      AND NOT EXISTS (SELECT 1 FROM person_erasure_locks WHERE email=b.invitee_email_folded)
      AND ${mark ? `o.end_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND (SELECT marked_at FROM booking_attendance WHERE booking_id=b.id) IS ?`
      : `o.start_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND b.calendar_required=0 AND b.imported=0
        AND b.calendar_provider_event_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM booking_payments WHERE booking_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM booking_payment_terms WHERE booking_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM payment_redemptions WHERE booking_id=b.id)
        AND NOT EXISTS (SELECT 1 FROM booking_reschedule_requests WHERE booking_id=b.id AND state='open')`})`);
    params.push(booking.id, booking.occurrence.id);
    if (mark) params.push(booking.attendance?.markedAt ?? null);
  }
  return { sql: `EXISTS (SELECT 1 FROM ${grant.eventId === null ? "(SELECT NULL AS id) e" : "event_types e"} WHERE ${clauses.join(" AND ")})`, params };
}

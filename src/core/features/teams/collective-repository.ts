import { createId, nowIso } from "../../shared/ids";
import type { CollectiveEvent, CollectiveEventInput, CollectiveHost, CollectiveHostInput } from "./collective-input";

type StoredHost = Omit<CollectiveHost, "windows"> & { windowsJson: string };
type StoredEvent = Omit<CollectiveEvent, "requiredHostIds" | "optionalHostIds"> & { requiredJson: string; optionalJson: string };

const hostColumns = "h.id, h.name, h.timezone, h.windows_json AS windowsJson, h.revision";
const eventColumns = `configuration.id AS eventTypeId, configuration.team_id AS teamId, configuration.required_hosts_json AS requiredJson,
  configuration.optional_hosts_json AS optionalJson, configuration.minimum_optional AS minimumOptional, configuration.revision`;

function readHost({ windowsJson, ...host }: StoredHost): CollectiveHost {
  return { ...host, windows: JSON.parse(windowsJson) };
}

function readEvent({ requiredJson, optionalJson, ...event }: StoredEvent): CollectiveEvent {
  return { ...event, requiredHostIds: JSON.parse(requiredJson), optionalHostIds: JSON.parse(optionalJson) };
}

/** Shared by the editor and the final admission check. */
export const collectiveEventSupported = `event.group_capacity IS NULL AND event.approval_required = 0 AND event.request_only = 0
  AND event.location_type <> 'google_meet'
  AND NOT EXISTS (SELECT 1 FROM json_each(event.locations_json) WHERE json_extract(value, '$.type') = 'google_meet')
  AND NOT EXISTS (SELECT 1 FROM event_type_prices WHERE event_type_id = event.id)
  AND NOT EXISTS (SELECT 1 FROM event_type_payment_terms
    WHERE event_type_id = event.id AND (deposit_kind <> 'none' OR late_cancel_fee_cents > 0 OR no_show_fee_cents > 0))`;

export class CollectiveRepository {
  constructor(private readonly db: D1Database) {}

  async listHosts() {
    const rows = await this.db.prepare(`SELECT ${hostColumns} FROM collective_hosts h ORDER BY h.name, h.id`).all<StoredHost>();
    return rows.results.map(readHost);
  }

  async createHost(input: CollectiveHostInput) {
    const id = createId(), revision = createId(), now = nowIso();
    await this.db.prepare("INSERT INTO collective_hosts (id, name, timezone, windows_json, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, input.name, input.timezone, JSON.stringify(input.windows), revision, now, now).run();
    return { ...input, id, revision };
  }

  async updateHost(id: string, input: CollectiveHostInput) {
    const revision = createId();
    const saved = await this.db.prepare("UPDATE collective_hosts SET name = ?, timezone = ?, windows_json = ?, revision = ?, updated_at = ? WHERE id = ? RETURNING id")
      .bind(input.name, input.timezone, JSON.stringify(input.windows), revision, nowIso(), id).first();
    return saved ? { ...input, id, revision } : undefined;
  }

  async assignedHosts(bookingId: string) {
    const result = await this.db.prepare(`SELECT host.id, host.name, host.timezone
      FROM collective_booking_hosts assigned JOIN collective_hosts host ON host.id = assigned.host_id
      WHERE assigned.booking_id = ? ORDER BY host.name, host.id`).bind(bookingId).all<{ id: string; name: string; timezone: string }>();
    return result.results;
  }

  async listEvents() {
    const rows = await this.db.prepare(`SELECT ${eventColumns} FROM collective_events configuration ORDER BY configuration.id`).all<StoredEvent>();
    return rows.results.map(readEvent);
  }

  async getEvent(eventId: string) {
    const row = await this.db.prepare(`SELECT ${eventColumns} FROM collective_events configuration WHERE configuration.id = ?`).bind(eventId).first<StoredEvent>();
    return row ? readEvent(row) : undefined;
  }

  async supportsEvent(eventId: string) {
    return Boolean(await this.db.prepare(`SELECT 1 FROM event_types event WHERE event.id = ? AND ${collectiveEventSupported}`).bind(eventId).first());
  }

  async hostsForSelection(ids: string[], bookingId?: string) {
    const query = bookingId
      ? "SELECT " + hostColumns + " FROM collective_booking_hosts assigned JOIN collective_hosts h ON h.id = assigned.host_id WHERE assigned.booking_id = ?"
      : "SELECT " + hostColumns + " FROM json_each(?) selected JOIN collective_hosts h ON h.id = selected.value";
    const rows = await this.db.prepare(query).bind(bookingId ?? JSON.stringify(ids)).all<StoredHost>();
    return rows.results.map(readHost);
  }

  async saveEvent(teamId: string, eventTypeId: string, input: CollectiveEventInput) {
    const revision = createId(), now = nowIso();
    const ids = JSON.stringify([...input.requiredHostIds, ...input.optionalHostIds]);
    const eligible = `event.id = ? AND ${collectiveEventSupported}
      AND EXISTS (SELECT 1 FROM teams WHERE id = ?)
      AND NOT EXISTS (SELECT 1 FROM json_each(?) selected LEFT JOIN collective_hosts h ON h.id = selected.value WHERE h.id IS NULL)
      AND (EXISTS (SELECT 1 FROM collective_events configuration WHERE configuration.id = event.id AND configuration.team_id = ?)
        OR (event.status = 'draft'
          AND NOT EXISTS (SELECT 1 FROM collective_events WHERE id = event.id)
          AND NOT EXISTS (SELECT 1 FROM bookings WHERE event_type_id = event.id)
          AND NOT EXISTS (SELECT 1 FROM booking_links WHERE event_type_id = event.id)
          AND NOT EXISTS (SELECT 1 FROM meeting_polls WHERE event_type_id = event.id)))`;
    const params = [eventTypeId, teamId, ids, teamId];
    // Attach only an unused draft. Subsequent edits keep existing booking assignments.
    const [, saved] = await this.db.batch([
      this.db.prepare(`INSERT INTO team_event_types (team_id, event_type_id, created_at, updated_at)
        SELECT ?, event.id, ?, ? FROM event_types event WHERE ${eligible}
        ON CONFLICT(team_id, event_type_id) DO NOTHING`).bind(teamId, now, now, ...params),
      this.db.prepare(`INSERT INTO collective_events (id, team_id, required_hosts_json, optional_hosts_json, minimum_optional, revision, created_at, updated_at)
        SELECT event.id, ?, ?, ?, ?, ?, ?, ? FROM event_types event WHERE ${eligible}
        ON CONFLICT(id) DO UPDATE SET required_hosts_json = excluded.required_hosts_json, optional_hosts_json = excluded.optional_hosts_json,
          minimum_optional = excluded.minimum_optional, revision = excluded.revision, updated_at = excluded.updated_at
        WHERE collective_events.team_id = excluded.team_id RETURNING id`)
        .bind(teamId, JSON.stringify(input.requiredHostIds), JSON.stringify(input.optionalHostIds), input.minimumOptional, revision, now, now, ...params),
    ]);
    return saved.results.length ? { ...input, eventTypeId, teamId, revision } : undefined;
  }
}

export function isCollectiveConfigurationConflict(error: unknown) {
  for (let depth = 0; error instanceof Error && depth < 8; depth++, error = error.cause) {
    if (error.message.includes("collective_configuration_unsupported")) return true;
  }
  return false;
}

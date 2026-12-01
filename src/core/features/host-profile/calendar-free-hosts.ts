import { createId, nowIso } from "../../shared/ids";
import { materializeSchedule } from "../availability/named-schedules";
import type { AvailabilityWindowInput } from "../event-types";

export type CalendarFreeHostInput = {
  handle: string;
  name: string;
  title: string;
  biography: string;
  timezone: string;
  windows: AvailabilityWindowInput[];
};
export type CalendarFreeHost = CalendarFreeHostInput & { id: string };

const selectHosts = `SELECT h.id, h.handle, h.name, h.title, h.biography, h.timezone, s.windows_json AS windowsJson
  FROM calendar_free_hosts h JOIN availability_schedules s ON s.id = h.schedule_id`;
type HostRow = Omit<CalendarFreeHost, "windows"> & { windowsJson: string };

function hostRecord({ windowsJson, ...host }: HostRow): CalendarFreeHost {
  return { ...host, windows: JSON.parse(windowsJson) as AvailabilityWindowInput[] };
}

export class CalendarFreeHosts {
  constructor(private readonly db: D1Database) {}

  async list() {
    return (await this.db.prepare(`${selectHosts} ORDER BY h.created_at, h.id`).all<HostRow>()).results.map(hostRecord);
  }

  async save(input: CalendarFreeHostInput, id?: string) {
    const now = nowIso();
    const schedule = id ? await this.db.prepare("SELECT schedule_id AS id FROM calendar_free_hosts WHERE id = ?").bind(id).first<{ id: string }>() : undefined;
    if (id && !schedule) return { kind: "not_found" as const };
    const hostId = id ?? createId(), scheduleId = schedule?.id ?? createId();
    const name = `${Array.from(input.name).slice(0, 100).join("")}’s hours`;
    try {
      await this.db.batch(schedule ? [
        this.db.prepare("UPDATE calendar_free_hosts SET handle=?, name=?, title=?, biography=?, timezone=?, updated_at=? WHERE id=?")
          .bind(input.handle, input.name, input.title, input.biography, input.timezone, now, hostId),
        this.db.prepare("UPDATE availability_schedules SET name=?, windows_json=?, updated_at=? WHERE id=?")
          .bind(name, JSON.stringify(input.windows), now, scheduleId),
        ...materializeSchedule(this.db, scheduleId, now),
      ] : [
        this.db.prepare("INSERT INTO availability_schedules (id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,created_at,updated_at) VALUES (?,?,?,0,'[]','[]',?,?)")
          .bind(scheduleId, name, JSON.stringify(input.windows), now, now),
        this.db.prepare("INSERT INTO calendar_free_hosts (id,handle,name,title,biography,timezone,schedule_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(hostId, input.handle, input.name, input.title, input.biography, input.timezone, scheduleId, now, now),
      ]);
    } catch (error) {
      if (error instanceof Error && /host_handle_taken|UNIQUE constraint failed: calendar_free_hosts.handle/.test(error.message)) return { kind: "handle_taken" as const };
      throw error;
    }
    return { kind: "saved" as const, host: { ...input, id: hostId } };
  }
}

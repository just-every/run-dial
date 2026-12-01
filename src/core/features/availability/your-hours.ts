import { createId, nowIso } from "../../shared/ids";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { bookingLimitsSchema, emptyBookingLimits, type BookingLimitsConfig } from "./booking-limits";
import { NamedSchedules, bindEvent, replaceEventWindows, scheduleWindowsSql } from "./named-schedules";
import type { AvailabilityWindow } from "./engine";
import type { ScheduleInput } from "./schedule-input";

export type Closures = Pick<ScheduleInput, "blockUsHolidays" | "reopenedHolidays" | "timeOff">;

/** The hours an install starts with: Monday to Friday, 09:00 to 17:00 wall clock in the host's zone. */
export const startingHours: AvailabilityWindow[] = [1, 2, 3, 4, 5].map(weekday => ({ weekday, startMinute: 540, endMinute: 1020 }));

/** `yours`, another schedule's id, or the event's own hours (optionally started from yours or another event's). */
export type HoursChoice = { uses: string; startFrom?: string };
export type HoursRead = {
  yours: ({ id: string; windows: AvailabilityWindow[] } & Closures) | null;
  others: { id: string; name: string; windows: AvailabilityWindow[]; eventIds: string[] }[];
  limits: BookingLimitsConfig;
  events: { id: string; title: string; uses: string }[];
};
type ScheduleRow = { id: string; name: string; windows_json: string; block_us_holidays: number; reopened_holidays_json: string; time_off_json: string; is_default: number };

/** Make "Your hours" when the install has none yet, and return its id. */
export async function yoursId(binding: D1Database) {
  const now = nowIso();
  await binding.prepare("INSERT INTO availability_schedules (id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,is_default,created_at,updated_at) SELECT ?,'Your hours',?,0,'[]','[]',1,?,? WHERE NOT EXISTS (SELECT 1 FROM availability_schedules WHERE is_default=1)")
    .bind(createId(), JSON.stringify(startingHours), now, now).run();
  return (await binding.prepare("SELECT id FROM availability_schedules WHERE is_default=1").first<{ id: string }>())!.id;
}

export class YourHours {
  constructor(private readonly binding: D1Database) {}

  /** One read for Settings › Hours, an event's choice of hours and the event list's lines. */
  async read(eventId?: string): Promise<HoursRead> {
    const host = eventId ? await this.eventHost(eventId) : undefined;
    const hostId = host?.hostId ?? null;
    const scheduleId = host?.scheduleId ?? null;
    const [schedules, bindings, events, limits] = await this.binding.batch([
      this.binding.prepare("SELECT id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,is_default FROM availability_schedules WHERE id IS ? OR (? IS NULL AND id NOT IN (SELECT schedule_id FROM calendar_free_hosts)) ORDER BY name,id").bind(scheduleId, hostId),
      this.binding.prepare("SELECT b.event_type_id AS eventId,b.schedule_id AS scheduleId FROM event_schedule_bindings b JOIN event_types e ON e.id=b.event_type_id WHERE e.calendar_free_host_id IS ? ORDER BY e.created_at,e.id").bind(hostId),
      this.binding.prepare("SELECT id,title FROM event_types WHERE calendar_free_host_id IS ? ORDER BY created_at,id").bind(hostId),
      this.binding.prepare("SELECT limits_json AS limitsJson FROM booking_limit_policies WHERE scope='host' AND ? IS NULL").bind(hostId),
    ]);
    const rows = schedules.results as ScheduleRow[], bound = bindings.results as { eventId: string; scheduleId: string }[];
    const yours = rows.find(row => scheduleId ? row.id === scheduleId : row.is_default === 1), limit = (limits.results as { limitsJson: string }[])[0];
    return {
      yours: yours ? { id: yours.id, windows: JSON.parse(yours.windows_json), blockUsHolidays: Boolean(yours.block_us_holidays), reopenedHolidays: JSON.parse(yours.reopened_holidays_json), timeOff: JSON.parse(yours.time_off_json) } : null,
      others: rows.filter(row => row !== yours).map(row => ({ id: row.id, name: row.name, windows: JSON.parse(row.windows_json), eventIds: bound.filter(item => item.scheduleId === row.id).map(item => item.eventId) })),
      limits: limit ? bookingLimitsSchema.parse(JSON.parse(limit.limitsJson)) : { ...emptyBookingLimits },
      events: (events.results as { id: string; title: string }[]).map(event => {
        const scheduleId = bound.find(item => item.eventId === event.id)?.scheduleId;
        return { id: event.id, title: event.title, uses: !scheduleId ? "own" : scheduleId === yours?.id ? "yours" : scheduleId };
      }),
    };
  }

  /** Which hours one event uses, changed in one atomic batch. Own hours keep the event's windows unless started from yours or another event's. */
  async choose(eventId: string, choice: HoursChoice): Promise<"saved" | "event_not_found" | "schedule_not_found" | "start_not_found"> {
    const host = await this.eventHost(eventId);
    if (!host) return "event_not_found";
    const now = nowIso();
    const touch = this.binding.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql} WHERE id=?`).bind(now, eventId);
    if (choice.uses !== "own") {
      const scheduleId = choice.uses === "yours" ? host.scheduleId ?? await yoursId(this.binding) : choice.uses;
      if (!await this.binding.prepare("SELECT 1 FROM availability_schedules s LEFT JOIN calendar_free_hosts h ON h.schedule_id=s.id WHERE s.id=? AND h.id IS ?").bind(scheduleId, host.hostId).first()) return "schedule_not_found";
      await this.binding.batch([touch, ...bindEvent(this.binding, eventId, scheduleId, now)]);
      return "saved";
    }
    const own = [touch, this.binding.prepare("DELETE FROM event_schedule_bindings WHERE event_type_id=?").bind(eventId)];
    if (!choice.startFrom || choice.startFrom === eventId) await this.binding.batch(own);
    else if (choice.startFrom === "yours") await this.binding.batch([...own, ...replaceEventWindows(this.binding, eventId, scheduleWindowsSql, [host.scheduleId ?? await yoursId(this.binding)], now)]);
    else if ((await this.eventHost(choice.startFrom))?.hostId !== host.hostId) return "start_not_found";
    else await this.binding.batch([...own, ...replaceEventWindows(this.binding, eventId, "SELECT weekday,start_minute,end_minute FROM recurring_availability_windows WHERE event_type_id=?", [choice.startFrom], now)]);
    return "saved";
  }

  /** Your holidays and time off. An install without yours first makes "Your hours"; no event is bound or given other windows. */
  async saveClosures(closures: Closures) {
    const id = await yoursId(this.binding);
    await this.binding.prepare(`UPDATE availability_schedules SET block_us_holidays=?,reopened_holidays_json=?,time_off_json=?,updated_at=${nextEventTimestampSql} WHERE id=?`)
      .bind(Number(closures.blockUsHolidays), JSON.stringify(closures.reopenedHolidays), JSON.stringify(closures.timeOff), nowIso(), id).run();
    return (await new NamedSchedules(this.binding).get(id))!;
  }

  private eventHost(eventId: string) {
    return this.binding.prepare("SELECT e.calendar_free_host_id AS hostId, h.schedule_id AS scheduleId FROM event_types e LEFT JOIN calendar_free_hosts h ON h.id=e.calendar_free_host_id WHERE e.id=?")
      .bind(eventId).first<{ hostId: string | null; scheduleId: string | null }>();
  }
}

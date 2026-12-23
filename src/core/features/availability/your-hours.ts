import { createId, nowIso } from "../../shared/ids";
import { nextEventTimestampSql } from "../../shared/event-revision";
import { personOfEvent, type PersonFilter } from "../../shared/people-sql";
import { bookingLimitsSchema, emptyBookingLimits, type BookingLimitsConfig } from "./booking-limits";
import { NamedSchedules, bindEvent, replaceEventWindows, scheduleWindowsSql } from "./named-schedules";
import type { AvailabilityWindow } from "./engine";
import { unchangedSince, type HoursRevision } from "./hours-revision";
import type { NamedSchedule, ScheduleInput } from "./schedule-input";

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
type ScheduleRow = { id: string; name: string; windows_json: string; block_us_holidays: number; reopened_holidays_json: string; time_off_json: string; is_default: number; host_id: string | null; host_default: number };

/** Make "Your hours", or another person's usual hours, when there are none yet, and return their id. */
export async function yoursId(binding: D1Database, person?: string | null, windows = startingHours) {
  const now = nowIso();
  if (person) {
    await binding.prepare("INSERT INTO availability_schedules (id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,host_id,host_default,created_at,updated_at) SELECT ?,name,?,0,'[]','[]',id,1,?,? FROM api_hosts WHERE id=? ON CONFLICT DO NOTHING")
      .bind(createId(), JSON.stringify(windows), now, now, person).run();
    return (await binding.prepare("SELECT id FROM availability_schedules WHERE host_default=1 AND host_id=?").bind(person).first<{ id: string }>())!.id;
  }
  await binding.prepare("INSERT INTO availability_schedules (id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,is_default,created_at,updated_at) SELECT ?,'Your hours',?,0,'[]','[]',1,?,? WHERE NOT EXISTS (SELECT 1 FROM availability_schedules WHERE is_default=1)")
    .bind(createId(), JSON.stringify(windows), now, now).run();
  return (await binding.prepare("SELECT id FROM availability_schedules WHERE is_default=1").first<{ id: string }>())!.id;
}

export class YourHours {
  constructor(private readonly binding: D1Database) {}

  /** One read for Settings › Hours, an event's choice of hours and the event list's lines. Given a person, only what is theirs. */
  async read(person?: PersonFilter): Promise<HoursRead> {
    const only = (owner: string) => person === undefined ? "" : `WHERE ${owner} IS ?`, values = person === undefined ? [] : [person];
    const [schedules, bindings, events, limits] = await this.binding.batch([
      this.binding.prepare(`SELECT id,name,windows_json,block_us_holidays,reopened_holidays_json,time_off_json,is_default,host_id,host_default FROM availability_schedules ${only("host_id")} ORDER BY name,id`).bind(...values),
      this.binding.prepare("SELECT b.event_type_id AS eventId,b.schedule_id AS scheduleId FROM event_schedule_bindings b JOIN event_types e ON e.id=b.event_type_id ORDER BY e.created_at,e.id"),
      this.binding.prepare(`SELECT id,title FROM event_types ${only(personOfEvent("event_types.id"))} ORDER BY created_at,id`).bind(...values),
      this.binding.prepare("SELECT limits_json AS limitsJson FROM booking_limit_policies WHERE scope=?").bind(person ?? "host"),
    ]);
    const rows = schedules.results as ScheduleRow[], bound = bindings.results as { eventId: string; scheduleId: string }[];
    const yours = rows.find(row => person ? row.host_default === 1 : row.is_default === 1), limit = (limits.results as { limitsJson: string }[])[0];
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
    const event = await this.binding.prepare(`SELECT ${personOfEvent("e.id")} AS person FROM event_types e WHERE e.id=?`).bind(eventId).first<{ person: string | null }>();
    if (!event) return "event_not_found";
    const now = nowIso();
    const touch = this.binding.prepare(`UPDATE event_types SET updated_at=${nextEventTimestampSql} WHERE id=?`).bind(now, eventId);
    if (choice.uses !== "own") {
      const scheduleId = choice.uses === "yours" ? await yoursId(this.binding, event.person) : choice.uses;
      // One person's saved change of hours must never move another person's event.
      if (!await this.binding.prepare("SELECT 1 FROM availability_schedules WHERE id=? AND host_id IS ?").bind(scheduleId, event.person).first()) return "schedule_not_found";
      await this.binding.batch([touch, ...bindEvent(this.binding, eventId, scheduleId, now)]);
      return "saved";
    }
    const own = [touch, this.binding.prepare("DELETE FROM event_schedule_bindings WHERE event_type_id=?").bind(eventId)];
    if (!choice.startFrom || choice.startFrom === eventId) await this.binding.batch(own);
    else if (choice.startFrom === "yours") await this.binding.batch([...own, ...replaceEventWindows(this.binding, eventId, scheduleWindowsSql, [await yoursId(this.binding, event.person)], now)]);
    else if (!await this.binding.prepare("SELECT 1 FROM event_types WHERE id=?").bind(choice.startFrom).first()) return "start_not_found";
    else await this.binding.batch([...own, ...replaceEventWindows(this.binding, eventId, "SELECT weekday,start_minute,end_minute FROM recurring_availability_windows WHERE event_type_id=?", [choice.startFrom], now)]);
    return "saved";
  }

  /** Your holidays and time off. An install without yours first makes "Your hours"; no event is bound or given other windows.
   * Closing days says nothing about when somebody works, so hours made here hold no weekly time until they are set.
   * With `judgedOn` it saves only over the hours as they then stood, and answers undefined when somebody changed them since. */
  async saveClosures(closures: Closures, person?: string | null): Promise<NamedSchedule>;
  async saveClosures(closures: Closures, person: string | null | undefined, judgedOn: HoursRevision): Promise<NamedSchedule | undefined>;
  async saveClosures(closures: Closures, person?: string | null, judgedOn?: HoursRevision) {
    const id = await yoursId(this.binding, person, []), unchanged = unchangedSince(judgedOn);
    const saved = await this.binding.prepare(`UPDATE availability_schedules SET block_us_holidays=?,reopened_holidays_json=?,time_off_json=?,updated_at=${nextEventTimestampSql} WHERE id=? AND ${unchanged.sql}`)
      .bind(Number(closures.blockUsHolidays), JSON.stringify(closures.reopenedHolidays), JSON.stringify(closures.timeOff), nowIso(), id, ...unchanged.params).run();
    return saved.meta.changes ? (await new NamedSchedules(this.binding).get(id))! : undefined;
  }
}

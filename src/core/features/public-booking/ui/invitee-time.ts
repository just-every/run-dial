import { bookingLocale, defaultBookingPreferences, type BookingPreferences } from "../../locales/client";
import { formatTimezoneLabel } from "../../../shared/timezone-lock";

function parts(value: string, timezone: string, preferences: BookingPreferences) {
  const instant = new Date(value);
  const formatter = new Intl.DateTimeFormat(bookingLocale(preferences.language), { timeZone: timezone, year: "numeric", month: "short", day: "numeric", weekday: "short", hour: preferences.timeFormat === "24" ? "2-digit" : "numeric", minute: "2-digit", ...hourOptions(preferences), timeZoneName: "shortOffset" });
  const values = formatter.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => values.find(item => item.type === type)?.value ?? "";
  const offset = part("timeZoneName");
  const wallTime = (items: Intl.DateTimeFormatPart[]) => items.filter(item => item.type !== "timeZoneName").map(item => item.value).join("");
  // Try the surrounding offsets, then verify the other instant really has the
  // same wall time. This also covers folds whose clocks move by half an hour.
  const ambiguous = [-24, 24].some(hours => {
    const nearby = formatter.formatToParts(new Date(instant.getTime() + hours * 3_600_000));
    const otherOffset = nearby.find(item => item.type === "timeZoneName")!.value;
    if (otherOffset === offset) return false;
    const candidate = new Date(instant.getTime() + (offsetMinutes(offset) - offsetMinutes(otherOffset)) * 60_000);
    return wallTime(formatter.formatToParts(candidate)) === wallTime(values);
  });
  return { offset: ambiguous ? offset : "", year: part("year"), month: part("month"), day: part("day"), weekday: part("weekday"), hour: part("hour"), minute: part("minute"), period: part("dayPeriod") };
}
function offsetMinutes(offset: string) {
  if (offset === "GMT" || offset === "UTC") return 0;
  const [, sign, hours, minutes = "0"] = /^(?:GMT|UTC)([+−-])(\d{1,2})(?::(\d{2}))?$/.exec(offset)!;
  return (sign === "+" ? 1 : -1) * (Number(hours) * 60 + Number(minutes));
}
function clock(value: ReturnType<typeof parts>, period = true) {
  return `${value.hour}${value.minute === "00" && value.period ? "" : `:${value.minute}`}${period && value.period ? ` ${value.period}` : ""}${value.offset ? ` ${value.offset}` : ""}`;
}
function date(value: ReturnType<typeof parts>, timezone: string) {
  const year = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric" }).format(new Date());
  return `${value.weekday} ${value.day} ${value.month}${value.year === year ? "" : ` ${value.year}`}`;
}
function hourOptions(preferences: BookingPreferences) {
  return preferences.timeFormat === "24" ? { hourCycle: "h23" as const } : { hour12: true };
}
export function formatTime(value: string, timezone: string, preferences = defaultBookingPreferences) {
  return clock(parts(value, timezone, preferences));
}
export function format(value: string, timezone: string, preferences = defaultBookingPreferences) {
  const valueParts = parts(value, timezone, preferences);
  return `${date(valueParts, timezone)}, ${clock(valueParts)}`;
}
export function formatRange(startAt: string, endAt: string, timezone: string, preferences = defaultBookingPreferences) {
  const start = parts(startAt, timezone, preferences), end = parts(endAt, timezone, preferences);
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day;
  const repeated = Boolean(start.offset || end.offset);
  return sameDay ? `${date(start, timezone)}, ${clock(start, repeated || start.period !== end.period)}${repeated ? " – " : "-"}${clock(end)}` : `${format(startAt, timezone, preferences)}-${format(endAt, timezone, preferences)}`;
}
export function formatDay(value: string, preferences = defaultBookingPreferences) {
  return date(parts(`${value}T12:00:00Z`, "UTC", preferences), "UTC");
}
export function formatLockedTime(value: string, timeZone: string, preferences: BookingPreferences, date = false) {
  return new Intl.DateTimeFormat(bookingLocale(preferences.language), {
    timeZone, hour: "numeric", minute: "2-digit", ...hourOptions(preferences),
    ...(date ? { year: "numeric", month: "short", day: "numeric" } as const : { timeZoneName: "longOffset" }),
  }).format(new Date(value));
}
export function formatWeeklyRange(time: { startAt: string; endAt: string }, timezone: string, lockedTimezone?: string | null, preferences = defaultBookingPreferences) {
  if (!lockedTimezone) return formatRange(time.startAt, time.endAt, timezone, preferences);
  const startZone = formatTimezoneLabel(time.startAt, lockedTimezone);
  const endZone = formatTimezoneLabel(time.endAt, lockedTimezone);
  const start = formatLockedTime(time.startAt, lockedTimezone, preferences, true);
  const end = formatLockedTime(time.endAt, lockedTimezone, preferences, true);
  return startZone === endZone ? `${start} – ${end} · ${startZone}` : `${start} · ${startZone} – ${end} · ${endZone}`;
}
export function formatWindow(dateValue: string, startMinute: number, endMinute: number) {
  const instant = (minute: number) => new Date(Date.parse(`${dateValue}T00:00:00Z`) + minute * 60_000).toISOString();
  return formatRange(instant(startMinute), instant(endMinute), "UTC");
}

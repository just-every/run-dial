import type { AvailabilityWindow, Closures, DateOverride } from "../core/features/availability";
import { clockLabel, hoursSummary } from "../core/shared/hours-label";

/** Hours and days off as the owner reads them on an approval. They hold no "today", so a request keeps its words while it waits. */
export const dayWords = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T00:00:00Z`));

export const visitsStay = "Visits already booked stay as they are";

export const weekWords = (windows: AvailabilityWindow[]) => `Weekly hours: ${windows.length ? hoursSummary(windows) : "none, so nothing can be booked"}`;

export const overrideWords = ({ hostDate, mode, windows }: DateOverride) => `${dayWords(hostDate)}: ${mode === "closed" ? "closed all day"
  : `open ${windows.map(window => `${clockLabel(window.startMinute)}–${clockLabel(window.endMinute)}`).join(", ")} only`}`;

const daysWords = ({ startDate, endDate }: Closures["timeOff"][number]) => startDate === endDate ? dayWords(startDate) : `${dayWords(startDate)} to ${dayWords(endDate)}`;

/** The days off after the change, and first the ones it takes off the list. */
export function closureWords(after: Closures, before: Closures) {
  const gone = before.timeOff.filter(old => !after.timeOff.some(range => range.startDate === old.startDate && range.endDate === old.endDate));
  return [
    ...gone.map(range => `No longer listed as closed: ${daysWords(range)}`),
    ...(after.timeOff.length ? after.timeOff.map(range => `Closed: ${daysWords(range)}`) : ["No days off"]),
    ...(after.blockUsHolidays ? ["Closed on US federal holidays"] : before.blockUsHolidays ? ["No longer closed on US federal holidays"] : []),
    ...(after.blockUsHolidays && after.reopenedHolidays.length ? [`Open although a holiday: ${after.reopenedHolidays.map(dayWords).join(", ")}`] : []),
  ];
}

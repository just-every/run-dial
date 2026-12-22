import type { AvailabilityWindow } from "./engine";
import { datePlus } from "./timezone";
import { usFederalHolidays } from "./us-holidays";
import type { Closures } from "./your-hours";

type Span = { startMinute: number; endMinute: number };

/** True when `after` offers no start that `before` did not: each span lies inside an old one and keeps its steps.
 * Cutting 09:00-17:00 back to 09:20 with half-hour starts opens 09:20, so that is not only closing. */
export const onlyCloses = (before: Span[], after: Span[], stepMinutes: number) => after.every(span =>
  before.some(old => span.startMinute >= old.startMinute && span.endMinute <= old.endMinute && (span.startMinute - old.startMinute) % stepMinutes === 0));

export const weekOnlyCloses = (before: AvailabilityWindow[], after: AvailabilityWindow[], stepMinutes: number) => [0, 1, 2, 3, 4, 5, 6].every(day =>
  onlyCloses(before.filter(({ weekday }) => weekday === day), after.filter(({ weekday }) => weekday === day), stepMinutes));

/** Whether a person's holidays and time off close this date on every event of theirs. */
export function closedOn(closures: Closures, date: string) {
  return closures.timeOff.some(range => date >= range.startDate && date <= range.endDate)
    || closures.blockUsHolidays && !closures.reopenedHolidays.includes(date) && usFederalHolidays(Number(date.slice(0, 4))).some(holiday => holiday.date === date);
}

/** Longer than any booking horizon; time off and holidays beyond it repeat the same weekdays. */
const horizonDays = 4000;

/** The dates from `today` on that `before` closed and `after` does not. */
export function reopenedDates(before: Closures, after: Closures, today: string) {
  const dates = new Set<string>();
  for (const range of before.timeOff) for (let date = range.startDate > today ? range.startDate : today; date.length === 10 && date <= range.endDate && dates.size < horizonDays;) {
    const covered = after.timeOff.find(other => date >= other.startDate && date <= other.endDate);
    if (!covered) dates.add(date);
    date = datePlus(covered?.endDate ?? date, 1);
  }
  if (before.blockUsHolidays) {
    const year = Number(today.slice(0, 4)), years = new Set([...Array.from({ length: horizonDays / 365 | 0 }, (_, ahead) => year + ahead), ...after.reopenedHolidays.map(date => Number(date.slice(0, 4)))]);
    for (const date of [...years].flatMap(usFederalHolidays).map(holiday => holiday.date)) if (date >= today && closedOn(before, date)) dates.add(date);
  }
  return [...dates].filter(date => !closedOn(after, date));
}

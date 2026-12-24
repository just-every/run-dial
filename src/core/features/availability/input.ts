import type { EventTypesService } from "../event-types";
import type { LinkEvent } from "../booking-links";
import type { AvailabilityRepository } from "./repository";
import type { CalendarBusyReader } from "./service";
import type { SlotEngineInput } from "./engine";
import { datePlus, firstInstantOfHostDate } from "./timezone";
import { endOfHostDate } from "./date-bounds";
import { withoutIntervals } from "./intervals";

/** `belowNotice` lifts the minimum notice alone, for a start still to come. `besideAnother` lets the visit stand beside
 * another one of the same person on purpose. `agreed` is a time the host agreed with the client, the only kind that an
 * event open for requests only is booked at: it offers no hours, so any hour may be agreed. */
export type OperatorAvailabilityOptions = { overrideNoticeAndHorizon: boolean; belowNotice?: boolean; besideAnother?: boolean; agreed?: boolean; overridePublishedAvailability?: boolean; includeRecommendations?: boolean };
/** The source that kept a read from completing. Nothing in its range may be offered. */
export type UnreadableSource = { source: "calendar" | "event"; code: string };
type LoadParameters = Parameters<typeof readAvailabilityInput>;

/** Offers, selection and private diagnostics need only know that the read did not complete. */
export async function loadAvailabilityInput(...parameters: LoadParameters) {
  const read = await readAvailabilityInput(...parameters);
  return "unreadable" in read ? undefined : read;
}

/** One authoritative, bounded read context for every availability answer. */
export async function readAvailabilityInput(
  dependencies: { repository: AvailabilityRepository; calendar: CalendarBusyReader; eventTypes: EventTypesService },
  event: LinkEvent, hostTimeZone: string, firstDate: string, days: number,
  now: Date, freshness: "cached" | "fresh", operatorOverride: OperatorAvailabilityOptions,
  excludedBookingId?: string,
) {
  if (event.requestOnly && !operatorOverride.agreed) return unreadable("event", "request_only");
  const anyHour = operatorOverride.overridePublishedAvailability || event.requestOnly;
  const groupIssue = event.groupCapacity == null ? undefined : await dependencies.repository.groupConfigurationIssue(event);
  if (groupIssue) return unreadable("event", groupIssue);
  const rangeStart = firstInstantOfHostDate(firstDate, hostTimeZone);
  const rangeEnd = endOfHostDate(datePlus(firstDate, days - 1), hostTimeZone);
  if (!rangeStart || !rangeEnd) return unreadable("event", "invalid_host_date");
  const busyStart = new Date(rangeStart.getTime() - event.beforeBufferMinutes * 60_000).toISOString();
  const busyEnd = new Date(rangeEnd.getTime() + event.afterBufferMinutes * 60_000).toISOString();
  const [busy, internalClaims, overrides, limitExclusions] = await Promise.all([
    // The connected calendar is the first person's; another person's diary is what Dial holds for them.
    event.person ? { kind: "ok" as const, calendarRequired: false, observedAt: now.toISOString(), intervals: [] }
      : dependencies.calendar.readBusy({ startAt: busyStart, endAt: busyEnd, freshness }),
    dependencies.repository.listInternalClaims(event.id, busyStart, busyEnd, excludedBookingId, event.hostDayBookingLimit === null ? [] : Array.from({ length: days }, (_, day) => datePlus(firstDate, day)), event.bookingLink?.id),
    event.bookingLink?.dates ? Promise.resolve(event.bookingLink.dates.map(date => ({ hostDate: date.hostDate, mode: "open" as const, windows: date.windows }))) : dependencies.eventTypes.effectiveDateOverrides(event.id, firstDate, days),
    dependencies.repository.limitsForRange(event.id, hostTimeZone, firstDate, days, excludedBookingId),
  ]);
  if (busy.kind !== "ok") return unreadable("calendar", busy.code);
  if (!overrides) return unreadable("event", "date_overrides_unavailable");
  if (event.locationType === "google_meet" && busy.calendarRequired === false) return unreadable("calendar", "calendar_not_connected");
  const ownEvents = await dependencies.repository.listOwnCalendarEvents(busyStart, busyEnd, busy.observedAt);
  const input: SlotEngineInput = {
    additionalExclusions: limitExclusions,
    hostTimeZone,
    recurringWindows: anyHour ? allDayWindows : event.availability,
    overrides: anyHour ? [] : overrides,
    constraints: {
      durationMinutes: event.durationMinutes,
      slotIncrementMinutes: anyHour ? 1 : event.slotIncrementMinutes,
      minimumNoticeMinutes: operatorOverride.belowNotice ? 0 : event.minimumNoticeMinutes,
      bookingHorizonDays: event.bookingHorizonDays,
      bookingHorizonMode: event.bookingHorizonMode,
      bookingStartDate: event.bookingStartDate,
      bookingEndDate: event.bookingEndDate,
      beforeBufferMinutes: event.beforeBufferMinutes,
      afterBufferMinutes: event.afterBufferMinutes,
      hostDayBookingLimit: event.hostDayBookingLimit,
      eventTypeId: event.id,
      groupCapacity: event.groupCapacity,
      besideAnother: operatorOverride.besideAnother,
      enforceMinimumNotice: !operatorOverride.overrideNoticeAndHorizon,
      enforceHorizon: !operatorOverride.overrideNoticeAndHorizon,
    },
    fromHostDate: firstDate,
    days,
    now,
    internalClaims,
    // Dial's own managed events read back from the conflict calendars are bookings, not external busy time: the
    // internal claims hold live bookings, and a cancelled or moved booking's old event must not keep its time blocked.
    calendarBusy: withoutIntervals(busy.intervals, ownEvents),
  };
  return { input, calendarRequired: busy.calendarRequired !== false, calendarObservedAt: busy.observedAt, range: { start: rangeStart.getTime(), end: rangeEnd.getTime() } };
}
const unreadable = (source: UnreadableSource["source"], code: string): { unreadable: UnreadableSource } => ({ unreadable: { source, code } });
const allDayWindows = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));

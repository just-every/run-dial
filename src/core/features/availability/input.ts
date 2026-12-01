import { matchCollectiveSlots } from "./collective";
import type { EventTypesService } from "../event-types";
import type { LinkEvent } from "../booking-links";
import type { AvailabilityRepository } from "./repository";
import type { CalendarBusyReader } from "./service";
import type { SlotEngineInput } from "./engine";
import { datePlus, firstInstantOfHostDate } from "./timezone";
import { endOfHostDate } from "./date-bounds";
import { withoutIntervals } from "./intervals";

export type OperatorAvailabilityOptions = { overrideNoticeAndHorizon: boolean; overridePublishedAvailability?: boolean; includeRecommendations?: boolean };
/** One authoritative, bounded read context for offers, selection and private diagnostics. */
export async function loadAvailabilityInput(
  dependencies: { repository: AvailabilityRepository; calendar: CalendarBusyReader; eventTypes: EventTypesService },
  event: LinkEvent, hostTimeZone: string, firstDate: string, days: number,
  now: Date, freshness: "cached" | "fresh", operatorOverride: OperatorAvailabilityOptions,
  excludedBookingId?: string,
) {
  if (event.requestOnly) return undefined;
  if (event.groupCapacity != null && await dependencies.repository.groupConfigurationIssue(event)) return undefined;
  const rangeStart = firstInstantOfHostDate(firstDate, hostTimeZone);
  const rangeEnd = endOfHostDate(datePlus(firstDate, days - 1), hostTimeZone);
  if (!rangeStart || !rangeEnd) return undefined;
  const busyStart = new Date(rangeStart.getTime() - event.beforeBufferMinutes * 60_000).toISOString();
  const busyEnd = new Date(rangeEnd.getTime() + event.afterBufferMinutes * 60_000).toISOString();
  const { repository } = dependencies;
  const configuration = await repository.collective.getEvent(event.id);
  if (configuration && (event.bookingLink || !await repository.collective.supportsEvent(event.id))) return undefined;
  const lastDate = datePlus(firstDate, days - 1);
  const [busy, internalClaims, overrides, limitExclusions, matcher] = await Promise.all([
    configuration ? { kind: "ok" as const, calendarRequired: false, observedAt: "", intervals: [] } : dependencies.calendar.readBusy({ startAt: busyStart, endAt: busyEnd, freshness }),
    configuration ? [] : repository.listInternalClaims(busyStart, busyEnd, excludedBookingId, event.hostDayBookingLimit === null ? [] : Array.from({ length: days }, (_, day) => datePlus(firstDate, day)), event.bookingLink?.id),
    event.bookingLink?.dates ? Promise.resolve(event.bookingLink.dates.map(date => ({ hostDate: date.hostDate, mode: "open" as const, windows: date.windows }))) : dependencies.eventTypes.effectiveDateOverrides(event.id, firstDate, days),
    repository.limitsForRange(event.id, hostTimeZone, firstDate, days, excludedBookingId),
    configuration ? (async () => {
      const hosts = await repository.collective.hostsForSelection([...configuration.requiredHostIds, ...configuration.optionalHostIds], excludedBookingId);
      const [claims, counts] = await Promise.all([
        repository.listCollectiveBusy(hosts.map(host => host.id), busyStart, busyEnd, excludedBookingId),
        event.hostDayBookingLimit === null ? new Map<string, number>() : repository.collectiveDayCounts(event.id, firstDate, lastDate, excludedBookingId),
      ]);
      return matchCollectiveSlots(event, configuration, hosts, claims, counts, Boolean(excludedBookingId));
    })() : undefined,
  ]);
  if (busy.kind !== "ok" || !overrides || (event.locationType === "google_meet" && busy.calendarRequired === false)) return undefined;
  const ownEvents = configuration ? [] : await repository.listOwnCalendarEvents(busyStart, busyEnd, busy.observedAt);
  const input: SlotEngineInput = {
    additionalExclusions: limitExclusions,
    hostTimeZone,
    recurringWindows: operatorOverride.overridePublishedAvailability ? allDayWindows : event.availability,
    overrides: operatorOverride.overridePublishedAvailability ? [] : overrides,
    constraints: {
      durationMinutes: event.durationMinutes,
      slotIncrementMinutes: operatorOverride.overridePublishedAvailability ? 1 : event.slotIncrementMinutes,
      minimumNoticeMinutes: event.minimumNoticeMinutes,
      bookingHorizonDays: event.bookingHorizonDays,
      bookingHorizonMode: event.bookingHorizonMode,
      bookingStartDate: event.bookingStartDate,
      bookingEndDate: event.bookingEndDate,
      beforeBufferMinutes: event.beforeBufferMinutes,
      afterBufferMinutes: event.afterBufferMinutes,
      hostDayBookingLimit: configuration ? null : event.hostDayBookingLimit,
      eventTypeId: event.id,
      groupCapacity: event.groupCapacity,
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
  return { input, matcher, calendarRequired: busy.calendarRequired !== false, range: { start: rangeStart.getTime(), end: rangeEnd.getTime() } };
}
const allDayWindows = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));

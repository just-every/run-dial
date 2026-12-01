import type { CollectiveAssignment, CollectiveEvent, CollectiveHost } from "../teams";
import type { EventTypeRecord } from "../event-types";
import type { AvailableSlot, BusyInterval } from "./engine";
import { hostDateForInstant } from "./engine";
import { windowsForDate } from "./windows";
import { fitsWindow, windowSpans, type WindowSpan } from "./window-spans";

export type CollectiveBusy = BusyInterval & { hostId: string };

export function matchCollectiveSlots(
  event: EventTypeRecord,
  configuration: CollectiveEvent,
  hosts: CollectiveHost[],
  busy: CollectiveBusy[],
  hostDayCounts: Map<string, number>,
  rescheduling: boolean,
) {
  const schedules = new Map(hosts.map(host => [host.id, { host, spansByDate: new Map<string, WindowSpan[]>(), busy: busy.filter(interval => interval.hostId === host.id) }]));
  const required = rescheduling ? hosts.map(host => host.id) : configuration.requiredHostIds;
  const optional = rescheduling ? [] : configuration.optionalHostIds;
  const minimum = rescheduling ? 0 : configuration.minimumOptional;

  return (slot: Pick<AvailableSlot, "startAt" | "endAt" | "hostDate">): CollectiveAssignment | undefined => {
    if (event.hostDayBookingLimit !== null && (hostDayCounts.get(slot.hostDate) ?? 0) >= event.hostDayBookingLimit) return undefined;
    // An existing collective booking must retain its entire original assignment.
    if (required.length < 1 || hosts.length < 2 || required.length + optional.length !== schedules.size) return undefined;
    const start = new Date(slot.startAt), end = new Date(slot.endAt);
    const occupiedStart = new Date(start.getTime() - event.beforeBufferMinutes * 60_000).toISOString();
    const occupiedEnd = new Date(end.getTime() + event.afterBufferMinutes * 60_000).toISOString();

    const available = (id: string) => {
      const schedule = schedules.get(id);
      if (!schedule) return false;
      const date = hostDateForInstant(slot.startAt, schedule.host.timezone);
      let spans = schedule.spansByDate.get(date);
      if (!spans) {
        const windows = windowsForDate(schedule.host.windows, [], date);
        spans = Array.from(windowSpans(date, schedule.host.timezone, windows).values()).flatMap(window => window.spans);
        schedule.spansByDate.set(date, spans);
      }
      return fitsWindow(spans, start, end) && !schedule.busy.some(interval => interval.startAt < occupiedEnd && interval.endAt > occupiedStart);
    };

    if (!required.every(available)) return undefined;
    const picked = minimum ? optional.filter(available).slice(0, minimum) : [];
    if (picked.length < minimum) return undefined;
    return {
      revision: configuration.revision,
      eventUpdatedAt: event.updatedAt,
      hosts: [...required, ...picked].map(id => ({ id, revision: schedules.get(id)!.host.revision })),
    };
  };
}

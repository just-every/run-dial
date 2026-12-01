import type { ApprovedRequestSlot } from "../booking-links";
import { diagnoseAvailability } from "./diagnostics";
import { type AvailableSlot, type SlotEngineInput, listAvailableSlots } from "./engine";
import { datePlus, hostDateAt, zonedOffsetLabel } from "./timezone";
import { fitsWindow, windowSpans, type WindowSpan } from "./window-spans";
import { windowsForDate } from "./windows";

const allDayWindows = Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 }));

export type RequestSlot = AvailableSlot & ApprovedRequestSlot;

/** An approved exception can extend hours on an open day. Date closures, conflicts and booking limits still apply. */
export function requestExceptionInput(input: SlotEngineInput): SlotEngineInput {
  return { ...input, recurringWindows: allDayWindows, overrides: input.overrides.filter(override => override.mode === "closed") };
}

/** Group invitee windows by the host days they touch, even across timezone and date boundaries. */
export function requestWindowsByHostDate(windows: ReadonlyArray<{ date: string; startMinute: number; endMinute: number }>, inviteeZone: string, hostZone: string, now: Date) {
  const dates = new Map<string, WindowSpan[]>();
  for (const date of new Set(windows.map(window => window.date))) {
    for (const { spans } of windowSpans(date, inviteeZone, windows.filter(window => window.date === date)).values()) {
      for (const span of spans) {
        if (span.end <= now.getTime()) continue;
        const first = hostDateAt(new Date(Math.max(span.start, now.getTime())), hostZone);
        const last = hostDateAt(new Date(span.end - 1), hostZone);
        for (let day = first; day <= last; day = datePlus(day, 1)) {
          const existing = dates.get(day) ?? [];
          existing.push(span);
          dates.set(day, existing);
        }
      }
    }
  }
  return new Map([...dates].sort(([left], [right]) => left.localeCompare(right)));
}

/** Scan one host day using the same fresh availability context for ordinary and exception slots. */
export function requestSlots(input: SlotEngineInput, requested: WindowSpan[]): RequestSlot[] {
  const windows = windowsForDate(input.recurringWindows, input.overrides, input.fromHostDate);
  const published = [...windowSpans(input.fromHostDate, input.hostTimeZone, windows).values()];
  const ordinary = listAvailableSlots(input).map(slot => ({ ...slot, outsidePublishedHours: false }));
  const exceptions = listAvailableSlots(requestExceptionInput(input))
    .filter(slot => !published.some(window => fitsWindow(window.spans, new Date(slot.startAt), new Date(slot.endAt))))
    .map(slot => ({ ...slot, outsidePublishedHours: true }));
  return [...ordinary, ...exceptions]
    .filter(slot => fitsWindow(requested, new Date(slot.startAt), new Date(slot.endAt)))
    .sort((left, right) => left.startAt.localeCompare(right.startAt));
}

/** The private link rechecks live constraints for the exact approved intervals. */
export function approvedRequestSlots(input: SlotEngineInput, approved: readonly ApprovedRequestSlot[]): AvailableSlot[] {
  const published = { ...input, constraints: { ...input.constraints, slotIncrementMinutes: 1 } };
  const exceptions = requestExceptionInput(published);
  const endDate = datePlus(input.fromHostDate, input.days);
  const now = input.now ?? new Date();
  return approved.flatMap(slot => {
    const start = new Date(slot.startAt);
    const hostDate = hostDateAt(start, input.hostTimeZone);
    if (hostDate < input.fromHostDate || hostDate >= endDate) return [];
    const result = diagnoseAvailability(slot.outsidePublishedHours ? exceptions : published, slot.startAt, now);
    return result.valid && result.endAt === slot.endAt
      ? [{ startAt: slot.startAt, endAt: slot.endAt, hostDate, hostOffset: zonedOffsetLabel(start, input.hostTimeZone) }]
      : [];
  });
}

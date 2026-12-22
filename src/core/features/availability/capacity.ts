import { endOfHostDate } from "./date-bounds";
import { dateCandidates, type AvailableSlot, type BusyInterval, type InternalClaim, type SlotEngineInput, type SlotExclusion } from "./engine";
import type { UnreadableSource } from "./input";
import { firstInstantOfHostDate, zonedOffsetLabel } from "./timezone";

/** Consecutive free starts at the event's own increment, with the same seats left at each. */
export type FreeStarts = { firstStartAt: string; lastStartAt: string; everyMinutes: number; starts: number; seatsLeft: number | null };
export type KnownCapacity = {
  date: string;
  status: "free" | "partly_booked" | "full" | "past" | "not_offered";
  freeStarts: FreeStarts[];
  /** How many more non-overlapping bookings of this event fit, buffers and limits included. Null for shared group times. */
  moreBookings: number | null;
  /** Starts that have gone by without a booking, hold, busy time or limit on them, by the hours and calendar as they read now. */
  unusedStarts: FreeStarts[];
  /** How many more bookings would have fitted in those starts. Null for shared group times. */
  unusedBookings: number | null;
  /** Everything on the host's time that date, across events. Counts only. */
  committed: { bookings: number; minutes: number; heldTimes: number };
  excluded: Array<{ rule: SlotExclusion; starts: number }>;
  /** Set only when the zone's offset changes during the date. */
  clockChange: { from: string; to: string } | null;
};
export type CapacityDate = KnownCapacity | { date: string; status: "unknown"; unreadable: UnreadableSource };

// These rules say the host never offered the start, whoever else has booked.
const neverOffered = new Set<SlotExclusion>(["schedule", "date_override", "start_increment", "minimum_notice", "horizon"]);
// These say only that it is too late or too early to book now. They say nothing about a start that has gone by.
const bookingTimeRules = new Set<SlotExclusion>(["minimum_notice", "horizon"]);

export function capacityOn(input: SlotEngineInput, date: string, now: Date): KnownCapacity {
  const every = dateCandidates(input, date, now);
  // The last starts of a window are too late to finish inside it. They explain a date only when nothing fits at all.
  const fitting = every.filter(candidate => candidate.fits);
  const candidates = [...new Map(fitting.map(candidate => [candidate.slot.startAt, candidate])).values()]
    .sort((left, right) => left.slot.startAt.localeCompare(right.slot.startAt))
    .map(candidate => Date.parse(candidate.slot.startAt) >= now.getTime() ? { ...candidate, begun: false }
      : { ...candidate, begun: true, exclusions: candidate.exclusions.filter(rule => !bookingTimeRules.has(rule)) });
  const open = candidates.filter(candidate => !candidate.begun && !candidate.exclusions.length);
  const unused = candidates.filter(candidate => candidate.begun && !candidate.exclusions.length);
  const offered = candidates.filter(candidate => !candidate.begun && !candidate.exclusions.some(rule => neverOffered.has(rule)));
  const start = firstInstantOfHostDate(date, input.hostTimeZone), end = endOfHostDate(date, input.hostTimeZone);
  const committed = commitments(input.internalClaims, start?.getTime() ?? 0, end?.getTime() ?? 0);
  const status = !offered.length ? candidates.some(candidate => candidate.begun) ? "past" : "not_offered"
    : !open.length ? "full"
    : open.length < offered.length || committed.bookings || committed.heldTimes ? "partly_booked" : "free";
  const counts = new Map<SlotExclusion, number>();
  for (const rule of candidates.flatMap(candidate => candidate.exclusions)) counts.set(rule, (counts.get(rule) ?? 0) + 1);
  if (!candidates.length) counts.set(input.overrides.some(override => override.hostDate === date) ? "date_override" : "schedule", every.length);
  const before = start && zonedOffsetLabel(start, input.hostTimeZone);
  const after = end && zonedOffsetLabel(new Date(end.getTime() - 60_000), input.hostTimeZone);
  const fitted = (free: typeof candidates) => input.constraints.groupCapacity == null ? moreBookings(input, date, free.map(candidate => candidate.slot)) : null;
  return {
    date, status, committed,
    freeStarts: runs(open, input.constraints.slotIncrementMinutes),
    moreBookings: fitted(open),
    unusedStarts: runs(unused, input.constraints.slotIncrementMinutes),
    unusedBookings: fitted(unused),
    excluded: [...counts].map(([rule, starts]) => ({ rule, starts })).sort((left, right) => right.starts - left.starts || left.rule.localeCompare(right.rule)),
    clockChange: before && after && before !== after ? { from: before, to: after } : null,
  };
}

/** Claims carry no names. Only bookings know their event type; every other claim is a temporary hold. */
function commitments(claims: InternalClaim[], start: number, end: number) {
  const overlap = claims.map(claim => ({
    booking: claim.eventTypeId !== undefined,
    minutes: (Math.min(end, Date.parse(claim.bookingEndAt ?? claim.endAt)) - Math.max(start, Date.parse(claim.bookingStartAt ?? claim.startAt))) / 60_000,
  })).filter(claim => claim.minutes > 0);
  const bookings = overlap.filter(claim => claim.booking);
  return { bookings: bookings.length, minutes: bookings.reduce((sum, claim) => sum + claim.minutes, 0), heldTimes: overlap.length - bookings.length };
}

function runs(open: Array<{ slot: AvailableSlot; seatsLeft: number | null }>, everyMinutes: number) {
  const result: FreeStarts[] = [];
  for (const { slot, seatsLeft } of open) {
    const last = result.at(-1);
    if (last && last.seatsLeft === seatsLeft && Date.parse(slot.startAt) - Date.parse(last.lastStartAt) === everyMinutes * 60_000) {
      last.lastStartAt = slot.startAt;
      last.starts += 1;
    } else result.push({ firstStartAt: slot.startAt, lastStartAt: slot.startAt, everyMinutes, starts: 1, seatsLeft });
  }
  return result;
}

/** Equal lengths make earliest-first the largest set. Each pick counts against the day's caps before the next. */
function moreBookings(input: SlotEngineInput, date: string, open: AvailableSlot[]) {
  const { beforeBufferMinutes, afterBufferMinutes, hostDayBookingLimit } = input.constraints;
  const room = hostDayBookingLimit === null ? Infinity : hostDayBookingLimit - input.internalClaims.filter(claim => claim.hostDate === date).length;
  const planned: BusyInterval[] = [];
  for (const slot of open) {
    if (planned.length >= room) break;
    const last = planned.at(-1);
    if (last && Date.parse(slot.startAt) - Date.parse(last.endAt) < (beforeBufferMinutes + afterBufferMinutes) * 60_000) continue;
    if (planned.length && input.additionalExclusions?.(slot.startAt, slot.endAt, planned).length) continue;
    planned.push(slot);
  }
  return planned.length;
}

import type { LinkEvent } from "../booking-links";
import { forRoundRobinHost, roundRobinPriorities, type RoundRobinHost } from "../teams";
import type { AvailabilityResult } from "./service";
import { datePlus, hostDateAt, zonedOffsetLabel } from "./timezone";
import { bookingLimitBoundary } from "./booking-limit-periods";
import type { AvailableSlot } from "./engine";

function compareShare(a: RoundRobinHost, b: RoundRobinHost) {
  return a.count * b.weight - b.count * a.weight;
}

export function eligiblePoolHosts(event: LinkEvent, hosts: RoundRobinHost[]) {
  const order = (a: RoundRobinHost, b: RoundRobinHost) =>
    roundRobinPriorities.indexOf(b.priority) - roundRobinPriorities.indexOf(a.priority)
    || compareShare(a, b)
    || a.count - b.count
    || (a.lastBooked ?? "").localeCompare(b.lastBooked ?? "")
    || a.hostId.localeCompare(b.hostId);
  const ranked = hosts.filter(host => (JSON.parse(host.windowsJson) as unknown[]).length > 0).sort(order);
  if (event.roundRobin?.mode !== "equal_distribution" || ranked.length === 0) return ranked;
  const mostBehind = ranked.reduce((lowest, host) => compareShare(lowest, host) <= 0 ? lowest : host);
  return ranked.filter(host => compareShare(host, mostBehind) === 0);
}

/** The public calendar is anchored to the event URL's timezone. Hosts can straddle either edge. */
export async function poolWeek(
  event: LinkEvent, hosts: RoundRobinHost[], pageZone: string, week: string,
  list: (event: LinkEvent, zone: string, from: string, days: number) => Promise<AvailabilityResult>,
): Promise<AvailabilityResult> {
  const startAt = bookingLimitBoundary(week, pageZone);
  const endAt = bookingLimitBoundary(datePlus(week, 7), pageZone);
  const sets = await Promise.all(eligiblePoolHosts(event, hosts).map(host => {
    const first = hostDateAt(new Date(startAt), host.timezone);
    const last = hostDateAt(new Date(Date.parse(endAt) - 1), host.timezone);
    const days = (Date.parse(last) - Date.parse(first)) / 86400_000 + 1;
    return list(forRoundRobinHost(event, host), host.timezone, first, days);
  }));
  const slots = new Map<string, AvailableSlot>();
  for (const set of sets) {
    for (const slot of set.slots) {
      if (slot.startAt < startAt || slot.startAt >= endAt || slots.has(slot.startAt)) continue;
      const instant = new Date(slot.startAt);
      slots.set(slot.startAt, { ...slot, hostDate: hostDateAt(instant, pageZone), hostOffset: zonedOffsetLabel(instant, pageZone) });
    }
  }
  return {
    state: "available", calendarRequired: false, week,
    slots: [...slots.values()].sort((a, b) => a.startAt.localeCompare(b.startAt)),
    recommendations: [], rankedSlots: [],
  };
}

import type { AppServices } from "../core/app/services";
import type { AvailabilityWindow, Closures, DateOverride } from "../core/features/availability";
import { closedOn, onlyCloses, reopenedDates, weekOnlyCloses } from "../core/features/availability/only-closes";
import { hostDateAt, zonedParts } from "../core/features/availability/timezone";
import { windowsForDate } from "../core/features/availability/windows";
import type { EventTypeRecord } from "../core/features/event-types/repository";
import { personOfBooking, type PersonRef } from "../core/shared/people-sql";
import { eventChangeClasses } from "./event-tool-support";
import { standard, type ToolContext } from "./native-tool";

/** What a change of hours leaves: weekly windows for the events in `of`, one date's windows, or the person's days off. */
export type HoursChange = {
  week?: { windows: AvailabilityWindow[]; of: string[] };
  date?: DateOverride;
  closures?: { before: Closures; after: Closures };
};
type Visit = { id: string; eventTypeId: string | null; eventTitle: string; startAt: string; endAt: string };
type Span = { startMinute: number; endMinute: number };

/** Taking free times away is everyday work: the page only offers less, and every visit stays. A change that opens one
 * time, even beside others that it closes, is judged as any change of a published page. */
export async function hoursChangeClasses(services: AppServices, events: EventTypeRecord[], change: HoursChange, ctx: ToolContext) {
  return await opensNothing(services, events.filter(event => event.status === "published"), change, ctx) ? standard() : eventChangeClasses(events);
}

async function opensNothing(services: AppServices, published: EventTypeRecord[], { week, date, closures }: HoursChange, ctx: ToolContext) {
  if (!published.length) return true;
  const reopened = closures ? reopenedDates(closures.before, closures.after, hostDateAt(new Date(ctx.now()), await zoneOf(services, published[0]))) : [];
  for (const event of published) {
    const step = event.slotIncrementMinutes;
    if (week?.of.includes(event.id) && !weekOnlyCloses(event.availability, week.windows, step)) return false;
    if (date && !onlyCloses(windowsForDate(event.availability, await services.eventTypes.effectiveDateOverrides(event.id, date.hostDate, 1), date.hostDate), date.windows, step)) return false;
    if (!reopened.length) continue;
    const overrides = await services.eventTypes.listDateAvailabilityOverrides(event.id) ?? [];
    if (reopened.some(day => windowsForDate(event.availability, overrides, day).length)) return false;
  }
  return true;
}

const zoneOf = async (services: AppServices, of: { person?: PersonRef }) => (await services.hostProfile.getProfile(of))?.timezone ?? "UTC";
const shown = 50;

/** The visits ahead that stand where `closed` says nothing can be booked any more. It names no client:
 * who they are is for dial.bookings.read, under the class that covers it. */
export async function visitsStanding(services: AppServices, ctx: ToolContext, person: string | undefined, closed: (visit: Visit, hostDate: string, span: Span) => boolean) {
  const zone = (person ? await services.hostProfile.people.get(person) : await services.hostProfile.getProfile())?.timezone ?? "UTC";
  const { results } = await ctx.db.prepare(`SELECT b.id,b.event_type_id AS eventTypeId,b.event_title AS eventTitle,o.start_at AS startAt,o.end_at AS endAt
    FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id
    WHERE b.state IN ('confirmed','rescheduled') AND o.end_at>? AND ${personOfBooking("b.id")} IS ? ORDER BY o.start_at,b.id`)
    .bind(new Date(ctx.now()).toISOString(), person ?? null).all<Visit>();
  const standing = results.filter(visit => {
    const start = new Date(visit.startAt), { hour, minute } = zonedParts(start, zone), startMinute = hour * 60 + minute;
    return closed(visit, hostDateAt(start, zone), { startMinute, endMinute: startMinute + (Date.parse(visit.endAt) - start.getTime()) / 60_000 });
  });
  return { visitsInClosedTime: standing.slice(0, shown).map(({ id, eventTitle, startAt }) => ({ id, eventTitle, startAt })),
    ...(standing.length > shown ? { visitsInClosedTimeCount: standing.length } : {}),
    ...(standing.length ? { next: "These visits still stand. Dial moved and cancelled none of them and told nobody. Read each with dial.bookings.read, then give it to another person or time with dial.bookings.reschedule, or call it off with dial.bookings.cancel." } : {}) };
}

/** The visits outside the hours these events have now, on one date or on any date, and on the person's days off when given.
 * `person` is whose hours they are, by id. No event need use them, and undefined is the first person. */
export async function visitsOutsideHours(services: AppServices, ctx: ToolContext, person: string | undefined, events: EventTypeRecord[], closures?: Closures, onDate?: string) {
  const hours = new Map(await Promise.all(events.map(async ({ id }) => [id, {
    week: (await services.eventTypes.getEventType(id))?.availability ?? [], overrides: await services.eventTypes.listDateAvailabilityOverrides(id) ?? [],
  }] as const)));
  return visitsStanding(services, ctx, person, (visit, hostDate, span) => {
    const own = hours.get(visit.eventTypeId ?? "");
    return Boolean(closures && closedOn(closures, hostDate)) || own !== undefined && (!onDate || onDate === hostDate)
      && !windowsForDate(own.week, own.overrides, hostDate).some(open => span.startMinute >= open.startMinute && span.endMinute <= open.endMinute);
  });
}

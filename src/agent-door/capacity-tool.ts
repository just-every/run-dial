import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { exclusionLabel, zonedOffsetLabel, zonedParts, type CapacityDate, type FreeStarts } from "../core/features/availability";
import { offerableEvent } from "../core/features/booking-links/prospect";
import { delegatedGuard, nativeEvent } from "../core/features/bookings/delegation";
import { opportunityBookings } from "../core/features/bookings/opportunities";
import { resolveEventDuration } from "../core/shared/event-duration";
import { hostDateSchema, ianaTimeZoneSchema } from "../core/shared/scheduling";
import { bookingReadClass } from "./booking-native-state";
import { bookingId, bookingList } from "./booking-schemas";
import { eventIdInput, eventRecord } from "./event-tool-support";
import { nativeTool, objectOutput, required, standard, type ToolContext } from "./native-tool";
import { refusal } from "./refusals";

const maxDays = 31, maxCustomerBookings = 10;
const dayNumber = (date: string) => Date.parse(date + "T00:00:00.000Z") / 86_400_000;
const daysIn = (from: string, through: string) => dayNumber(through) - dayNumber(from) + 1;

const customerBooking = z.object({
  id: bookingId.shape.id.optional(), installationId: bookingList.shape.installationId, opportunityId: bookingList.shape.opportunityId,
}).strict().refine(args => args.id ? !args.installationId && !args.opportunityId : args.installationId && args.opportunityId,
  "Supply a booking id, or installationId and opportunityId together.");
const input = z.object({
  eventTypeId: eventIdInput.shape.id, fromDate: hostDateSchema, throughDate: hostDateSchema.optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(), inviteeTimezone: ianaTimeZoneSchema.optional(),
  customerBooking: customerBooking.optional(),
}).strict().refine(args => {
  const days = daysIn(args.fromDate, args.throughDate ?? args.fromDate);
  return days >= 1 && days <= maxDays;
}, `Choose a range of 1 to ${maxDays} host dates that ends on or after its start.`);

const bookingScopes = ["dial:outcomes", "dial:read"];

/** An instant as the wall clock reads in a zone, with its own offset, so a clock change is never hidden. */
function localTime(instant: string, zone: string) {
  const at = new Date(instant), { year, month, day, hour, minute } = zonedParts(at, zone);
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}${zonedOffsetLabel(at, zone).slice(3)}`;
}

function calendarState(dates: CapacityDate[], read: { connected: boolean; observedAt: string } | null) {
  const failed = dates.some(date => date.status === "unknown" && date.unreadable.source === "calendar");
  if (!read) return { state: failed ? "unreadable" : "not_read", observedAt: null };
  return { state: failed ? "partly_read" : read.connected ? "read" : "not_connected", observedAt: read.observedAt };
}

export function capacityTool(services: AppServices): ToolDefinition {
  // Read the customer's own bookings through the current-outcomes projection: this host only, no contact details.
  const ownBookings = async (reference: z.output<typeof customerBooking>, hostId: string, ctx: ToolContext) => {
    const lookup = reference.id ? { id: reference.id }
      : { installationId: required(reference.installationId), opportunityId: required(reference.opportunityId) };
    const page = await opportunityBookings(ctx.db, { ...lookup, hostId }, { limit: maxCustomerBookings, offset: 0 });
    if (reference.id && !page.totalCount) throw new ToolRefusal("not_found", "The booking is unavailable to this host.", {
      next: "Check the booking ID, or repeat the call without customerBooking.",
    });
    return page;
  };
  // Name only the actions that can work now, by the same guard that decides the write.
  const nextActions = async (eventTypeId: string, calendarConnected: boolean, own: Awaited<ReturnType<typeof ownBookings>> | undefined, ctx: ToolContext) => {
    const offerable = (id: string, guard = delegatedGuard(undefined, "created")) => ctx.db.prepare(
      `SELECT 1 FROM event_types e WHERE e.id=? AND ${offerableEvent} AND ${guard.sql}`).bind(id, ...guard.params).first();
    const grant = (eventId: string) => ({ operationId: ctx.operationId, operatorId: ctx.person.id, eventId });
    const movable = async (id: string) => {
      const booking = await services.bookings.getForOperator(id);
      return Boolean(booking?.eventTypeId && !booking.changePolicy?.rescheduleReason
        && await offerable(booking.eventTypeId, delegatedGuard(grant(booking.eventTypeId), "rescheduled", booking)));
    };
    const move = !calendarConnected && (await Promise.all((own?.bookings ?? []).map(({ id }) => movable(id)))).includes(true);
    return {
      hold: await offerable(eventTypeId) ? { tool: "dial.booking_links.offer_times", scope: "dial:offer-times" } : null,
      book: !calendarConnected && await offerable(eventTypeId, delegatedGuard(grant(eventTypeId), "created"))
        ? { tool: "dial.bookings.create", scope: "dial:book" } : null,
      ...(own ? { move: move ? { tool: "dial.bookings.reschedule", scope: "dial:reschedule" } : null } : {}),
      otherwise: "Where an action is null, the customer books on the event's page, or changes a booking with the manage link in their confirmation email. Otherwise, or if the customer asked not to be written to, the host makes the change in Dial.",
    };
  };
  return nativeTool({
    name: "dial.availability.capacity", title: "Check real capacity on dates", scope: "dial:availability", readOnly: true,
    description: `Use before promising a date or answering about an accepted order. For up to ${maxDays} host dates, returns what is free, what is already committed (counts only), why starts are excluded, the time zone and when it was computed. Reads the calendar fresh. A date whose source cannot be read is unknown, never free. On a date gone by, unusedStarts are the open starts nobody took. Add customerBooking to include that customer's own booking (also needs dial:outcomes or dial:read). Reserves nothing. Read again just before promising, then book or hold.`,
    input, outputSchema: objectOutput, classes: ["standard", "sensitive"],
    clauses: ["AVAIL-001", "AVAIL-004", "AVAIL-009", "AVAIL-010", "EVENT-011", "AGENT-001"],
    async authorize(args, ctx) {
      if (args.customerBooking && !bookingScopes.some(scope => ctx.scopes.includes(scope)))
        throw new ToolRefusal("insufficient_scope", "Including a customer's booking needs dial:outcomes or dial:read as well as dial:availability.", {
          next: "Repeat the call without customerBooking for capacity alone, or ask the owner to grant dial:outcomes.",
        });
    },
    classify: args => args.customerBooking
      ? [...standard(), ...bookingReadClass(args.customerBooking.id ? 1 : maxCustomerBookings)] : standard(),
    async run(args, ctx) {
      required(await nativeEvent(ctx.db, args.eventTypeId));
      const event = await eventRecord(services, args.eventTypeId);
      const profile = await services.hostProfile.getProfile(event);
      if (!profile) throw refusal("host_profile_required");
      if (event.status !== "published" || event.requestOnly) throw refusal("event_unavailable");
      const durationMinutes = resolveEventDuration(event, args.durationMinutes);
      if (durationMinutes === undefined) throw refusal("invalid_duration");
      const throughDate = args.throughDate ?? args.fromDate;
      const now = new Date(ctx.now()), zone = profile.timezone;
      const own = args.customerBooking && await ownBookings(args.customerBooking, profile.id, ctx);
      const { dates, calendar } = await services.availability.capacityForRange({ ...event, durationMinutes }, zone,
        args.fromDate, daysIn(args.fromDate, throughDate), now);

      const local = (instant: string) => ({ host: localTime(instant, zone),
        ...(args.inviteeTimezone ? { invitee: localTime(instant, args.inviteeTimezone) } : {}) });
      const customerBookings = own?.bookings.map(({ id, state, occurrence }) => ({ id, state, committed: state !== "cancelled",
        occurrenceId: occurrence.id, startAt: occurrence.startAt, endAt: occurrence.endAt, startLocal: local(occurrence.startAt) }));
      const localRuns = (starts: FreeStarts[]) => starts.map(({ seatsLeft, ...run }) => ({ ...run, firstLocal: local(run.firstStartAt),
        lastLocal: local(run.lastStartAt), ...(seatsLeft === null ? {} : { seatsLeft }) }));
      const describe = (date: CapacityDate) => date.status === "unknown"
        ? { ...date, meaning: "Dial could not read this date. Do not treat it as free." }
        : { ...date,
          freeStarts: localRuns(date.freeStarts), unusedStarts: localRuns(date.unusedStarts),
          excluded: date.excluded.map(item => ({ ...item,
            meaning: item.rule === "dial_booking" ? "overlaps an existing Dial booking or temporary hold" : exclusionLabel(item.rule) })) };
      return { result: {
        computedAt: now.toISOString(), hostTimezone: zone, inviteeTimezone: args.inviteeTimezone ?? null,
        fromDate: args.fromDate, throughDate,
        event: { id: event.id, title: event.title, durationMinutes, beforeBufferMinutes: event.beforeBufferMinutes,
          afterBufferMinutes: event.afterBufferMinutes, groupCapacity: event.groupCapacity ?? null },
        calendar: calendarState(dates, calendar),
        dates: dates.map(describe),
        ...(own && customerBookings ? { customerBookings, customerBookingsTotal: own.totalCount } : {}),
        reserved: false,
        notice: "Nothing is held by this answer. Any free time can go until it is booked or held.",
        next: await nextActions(event.id, calendar?.connected ?? true, own, ctx),
      } };
    },
  });
}

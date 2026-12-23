import { z } from "zod";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import { nativeEvent } from "../core/features/bookings/delegation";
import type { PersonRef } from "../core/shared/people-sql";
import { theirEvents } from "./scheduling-access";
import { personInput } from "./whose";
import { hostDateSchema, ianaTimeZoneSchema } from "../core/shared/scheduling";
import { bookingLimitsSchema } from "../core/features/availability/booking-limits";
import { hasSupportedInstantPrecision } from "../core/shared/instants";
import { availabilityScheduleTools } from "./availability-schedule-tools";
import { capacityTool } from "./capacity-tool";
import { localTime } from "./reply-facts";
import { eventChangeClasses,eventIdInput,eventRecord,eventWrite } from "./event-tool-support";
import { nativeTool,objectOutput,required,standard } from "./native-tool";

const scopeInput = z.object({ scope: z.union([z.literal("host"), z.string().length(26)]), person: personInput }).strict();
const needsPerson = (args: { scope: string }) => args.scope === "host";
const limitScope = (scope: string, whose: PersonRef | null) => scope === "host" ? whose?.id ?? scope : scope;
const hoursChoice = z.union([
  z.object({ uses: z.literal("own"), startFrom: z.union([z.literal("yours"), z.string().length(26)]).optional() }).strict(),
  z.object({ uses: z.union([z.literal("yours"), z.string().length(26)]) }).strict(),
]);

export function availabilityTools(services: AppServices): ToolDefinition[] {
  const read = { scope: "dial:read", readOnly: true, outputSchema: objectOutput, classes: ["standard"] as ["standard"], classify: () => standard() };
  const requireScope = async (scope: string) => { if (scope !== "host") await eventRecord(services, scope); };
  return [
    nativeTool({
      ...read, name: "dial.availability.get_hours", title: "Read Your hours", description: "Read a person's native hours, holidays, time off, named schedules, limits and each event's hours choice.",
      input: z.object({ person: personInput }).strict(), clauses: ["AVAIL-001", "AVAIL-010", "AVAIL-011"],
      async run(_args, ctx) {
        const hours = await services.yourHours.read(ctx.whose?.id ?? null), theirs = await theirEvents(ctx.db, ctx.whose);
        return { result: { ...(ctx.named ? { person: ctx.named } : {}), ...hours, events: hours.events.filter(event => theirs(event.id)),
          others: hours.others.map(schedule => ({ ...schedule, eventIds: schedule.eventIds.filter(theirs) })) } };
      },
    }),
    eventWrite(services, {
      name: "dial.availability.choose_event_hours", title: "Choose an event's hours", description: "Use Your hours, a native named schedule, or the event's own hours, optionally starting from Your hours or another event. Native missing-source refusals are preserved.",
      input: eventIdInput.extend({ hours: hoursChoice }).strict(), clauses: ["AVAIL-001", "AVAIL-011"],
      items: async args => {
        if (args.hours.uses === "yours") return ["Use Your hours for this event"];
        if (args.hours.uses !== "own") {
          const schedule = required(await services.namedSchedules.get(args.hours.uses));
          return [`Use named schedule ${schedule.name} (${schedule.id})`];
        }
        const source = "startFrom" in args.hours ? args.hours.startFrom : undefined;
        return [!source ? "Use this event's own existing windows" : source === "yours" ? "Use own hours copied from Your hours" : `Use own hours copied from ${(await eventRecord(services, source)).title} (${source})`];
      },
      run: async args => {
        const result = await services.yourHours.choose(args.id, args.hours);
        if (result !== "saved") throw refusal(result);
        return { result: await eventRecord(services, args.id) };
      },
    }),
    nativeTool({
      ...read, name: "dial.availability.get_limits", title: "Read booking limits", description: "Read native booking counts, meeting-minute caps and invitee gap for a person's whole calendar (scope host) or one existing event.",
      input: scopeInput, needsPerson, clauses: ["AVAIL-010"],
      run: async (args, { whose }) => { await requireScope(args.scope); return { result: await services.bookingLimits.get(limitScope(args.scope, whose)) }; },
    }),
    nativeTool({
      name: "dial.availability.save_limits", title: "Save booking limits", description: "Replace native booking limits for a person's whole calendar (scope host) or one event; existing event scope is verified before writing.",
      scope: "dial:write", readOnly: false, input: scopeInput.extend({ limits: bookingLimitsSchema }).strict(), needsPerson, outputSchema: objectOutput,
      classes: ["standard", "live", "external"], clauses: ["AVAIL-010"],
      classify: async (args, ctx) => {
        if (args.scope !== "host") return eventChangeClasses([await eventRecord(services, args.scope)]);
        const theirs = await theirEvents(ctx.db, ctx.whose);
        return eventChangeClasses((await services.eventTypes.listEventTypes()).filter(event => theirs(event.id)));
      },
      revisionType: "string", revision: async (args, ctx) => {
        await requireScope(args.scope);
        return (await ctx.db.prepare("SELECT updated_at AS updatedAt FROM booking_limit_policies WHERE scope=?").bind(limitScope(args.scope, ctx.whose)).first<{ updatedAt: string }>())?.updatedAt ?? null;
      },
      summary: async (args, { named }) => {
        const target = args.scope === "host" ? { name: named ? `Booking limits of ${named.name}` : "Host-wide booking limits" } : await eventRecord(services, args.scope).then(event => ({ id: event.id, name: event.title }));
        return { target, items: [`Replace ${args.scope === "host" ? "host-wide" : "event"} booking limits`, `Limits: ${JSON.stringify(args.limits)}`] };
      },
      run: async (args, { whose }) => { await requireScope(args.scope); return { result: await services.bookingLimits.save(limitScope(args.scope, whose), args.limits) }; },
    }),
    nativeTool({
      ...read, name: "dial.availability.diagnose", title: "Diagnose a proposed time", description: "Run native operator diagnostics with fresh calendar availability. The optional override affects only notice and horizon in this diagnosis; it never creates a booking or bypasses conflict checks.",
      input: eventIdInput.extend({
        startAt: z.string().datetime().refine(hasSupportedInstantPrecision, "Use an instant with at most millisecond precision."),
        durationMinutes: z.number().int().min(5).max(480).optional(),
        overrideNoticeAndHorizon: z.boolean().default(false),
      }).strict(), clauses: ["AVAIL-009", "AVAIL-004", "EVENT-011"],
      run: async (args, ctx) => {
        const result = await services.availability.diagnoseOperatorTime(args.id, args.startAt, { overrideNoticeAndHorizon: args.overrideNoticeAndHorizon }, new Date(ctx.now()), args.durationMinutes);
        if (result.kind !== "evaluated") throw refusal(result.kind);
        return { result: result.diagnosis };
      },
    }),
    nativeTool({
      ...read, scope: "dial:availability", name: "dial.availability.slots", title: "List available times",
      description: "Read one week of native published slots from a host date. Omit week to start today. local is the start in the visitor's zone, or in the host's when you give no inviteeTimezone; book with the slot's startAt. No hold. Booking rechecks conflicts.",
      input: z.object({ eventTypeId: eventIdInput.shape.id, week: hostDateSchema.optional(),
        inviteeTimezone: ianaTimeZoneSchema.optional(), durationMinutes: z.number().int().min(5).max(480).optional() }).strict(),
      clauses: ["AVAIL-001", "AVAIL-004", "EVENT-011"],
      async run(args, ctx) {
        required(await nativeEvent(ctx.db, args.eventTypeId));
        const event = await eventRecord(services, args.eventTypeId);
        const profile = required(await services.hostProfile.getProfile(event));
        if (event.status !== "published" || event.requestOnly) throw refusal("event_unavailable");
        const result = required(await services.availability.listPublicWeek(profile.handle, event.slug, args.week,
          args.inviteeTimezone, new Date(ctx.now()), args.durationMinutes));
        if ("kind" in result) throw refusal(result.kind);
        if (result.state !== "available") throw refusal("calendar_unavailable");
        const timezone = event.bookingPolicy?.lockedTimezone ?? args.inviteeTimezone ?? profile.timezone;
        return { result: { week: result.week, hostTimezone: profile.timezone, timezone, slots: result.slots.map(slot => ({ ...slot, local: localTime(slot.startAt, timezone) })), calendarRequired: result.calendarRequired } };
      },
    }),
    capacityTool(services),
    ...availabilityScheduleTools(services),
  ];
}

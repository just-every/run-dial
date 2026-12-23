import { theirEvents } from "./scheduling-access";
import { personInput } from "./whose";
import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { EventTypeRecord } from "../core/features/event-types";
import { eventDetailsInputSchema,eventTypeCreationSchema,eventTypeInputSchema } from "../core/features/event-types/event-input";
import { eligibleBookingUrl } from "../core/features/host-setup/eligibility";
import { missingEvent } from "./refusals";
import { eventConfigurationTools } from "./event-configuration-tools";
import { eventHoursTools } from "./event-hours-tools";
import { eventIdInput,eventRecord,eventWrite,requireFreeSlug,validateEventQuestions,withFreeSlug } from "./event-tool-support";
import { offerWords } from "./event-words";
import { without } from "../core/shared/without";
import { arrayOutput,nativeTool,objectOutput,required,standard } from "./native-tool";

/** Whether customers can pay a priced event now. Publication does not wait for Stripe, so an agent is told. */
async function cardPayments(services: AppServices, event: EventTypeRecord) {
  const quote = await services.payments.quote(event.id, event.durationMinutes);
  if (!quote) return { needed: false };
  return quote.kind === "available" ? { needed: true, ready: true } : { needed: true, ready: false, reason: quote.reason,
    next: "Have the owner connect Stripe in Settings, Stripe payments. Until then the page offers times, and every customer who picks one is refused at the payment." };
}

export function eventTools(services: AppServices): ToolDefinition[] {
  const read = { scope: "dial:read", readOnly: true, classes: ["standard"] as ["standard"], classify: () => standard() };
  const editClauses = ["EVENT-001", "EVENT-002", "EVENT-003", "EVENT-004", "EVENT-011", "NOTIFY-009"];
  return [
    nativeTool({
      ...read, name: "dial.event.list", title: "List event types", description: "List a person's native event types, including drafts and disabled offers.",
      input: z.object({ person: personInput }).strict(), outputSchema: arrayOutput, clauses: ["EVENT-001"],
      async run(_args, ctx) {
        const theirs = await theirEvents(ctx.db, ctx.whose);
        return { result: (await services.eventTypes.listEventTypes()).filter(event => theirs(event.id)) };
      },
    }),
    nativeTool({
      ...read, name: "dial.event.get", title: "Read event type", description: "Read one native event type with its questions and effective recurring windows.",
      input: z.object({ id: z.string().min(1).max(200) }).strict(), outputSchema: objectOutput, clauses: ["EVENT-001", "EVENT-002", "EVENT-003", "EVENT-004"],
      run: async args => ({ result: await eventRecord(services, args.id) }),
    }),
    nativeTool({
      name: "dial.event.create", title: "Create draft event type", description: "Create a native draft. The slug is one event type's across everyone here, so give each person's event its own. Omitted hours use Your hours, which start as Monday to Friday 09:00–17:00 host time if never set. Check the returned availability before publishing, which is a separate command.",
      scope: "dial:write", readOnly: false, input: eventTypeCreationSchema.strict().safeExtend({ person: personInput }), outputSchema: objectOutput,
      classes: ["standard"], clauses: editClauses, classify: () => standard(),
      summary: async (args, { named, whose }) => {
        await requireFreeSlug(services, args.slug, whose?.handle);
        return { target: { name: args.title }, items: [`Create a draft event type${named ? ` for ${named.name}` : ""}`, `Settings: ${JSON.stringify(without(args, "person"))}`] };
      },
      run: async (args, { whose }) => ({ result: await withFreeSlug(services, args.slug, whose?.handle, undefined, services.eventTypes.createEventType(without(args, "person"), whose?.id)) }),
    }),
    nativeTool({
      name: "dial.event.duplicate", title: "Duplicate event type", description: "Copy a native event type into a new draft with its native settings and schedule binding.",
      scope: "dial:write", readOnly: false, input: eventIdInput, outputSchema: objectOutput,
      classes: ["standard"], clauses: ["EVENT-001", "NOTIFY-009", "AVAIL-011"],
      classify: async args => { await eventRecord(services, args.id); return standard(); },
      revisionType: "string", revision: async args => (await eventRecord(services, args.id)).updatedAt,
      summary: async args => { const event = await eventRecord(services, args.id); return { target: { id: event.id, name: event.title }, items: ["Create a draft copy without bookings, requests or history"] }; },
      run: async args => ({ result: required(await services.eventTypes.duplicateEventType(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.update_details", title: "Update event details", description: "Replace native event details while preserving hours and alternative-request settings. Referenced template questions remain protected.",
      input: z.object({ id: eventIdInput.shape.id, details: eventDetailsInputSchema.strict() }).strict(), clauses: editClauses,
      items: async (args, event) => {
        await requireFreeSlug(services, args.details.slug, event.person?.handle, args.id);
        return ["Replace event details", `Details: ${JSON.stringify(args.details)}`];
      },
      run: async args => {
        await validateEventQuestions(services, args.id, args.details.questions);
        return { result: required(await withFreeSlug(services, args.details.slug, undefined, args.id, services.eventTypes.updateEventDetails(args.id, args.details))) };
      },
    }),
    eventWrite(services, {
      name: "dial.event.update", title: "Replace event configuration", description: "Replace the full native event configuration, including weekly hours and alternative requests. Changed hours detach the event from a shared schedule.",
      input: z.object({ id: eventIdInput.shape.id, event: eventTypeInputSchema.strict() }).strict(), clauses: [...editClauses, "AVAIL-001", "AVAIL-011"],
      items: async (args, event) => {
        await requireFreeSlug(services, args.event.slug, event.person?.handle, args.id);
        return ["Replace complete event configuration", `Settings: ${JSON.stringify(args.event)}`];
      },
      run: async args => {
        await validateEventQuestions(services, args.id, args.event.questions);
        return { result: required(await withFreeSlug(services, args.event.slug, undefined, args.id, services.eventTypes.updateEventType(args.id, args.event))) };
      },
    }),
    eventWrite(services, {
      name: "dial.event.set_alternative_requests", title: "Set alternative-time requests", description: "Enable or disable the native event's alternative-time request option.",
      input: eventIdInput.extend({ enabled: z.boolean() }).strict(), clauses: ["EVENT-001", "EVENT-006", "REQUEST-001"],
      items: args => [`Alternative-time requests: ${args.enabled ? "enabled" : "disabled"}`],
      run: async args => ({ result: required(await services.eventTypes.setAlternativeRequests(args.id, args.enabled)) }),
    }),
    nativeTool({
      ...read, name: "dial.event.readiness", title: "Read publication readiness", description: "Read native publication and request-opening readiness from recorded provider health, including missing requirements and health age. Publishing performs live checks. cardPayments says whether customers can pay an event with a price; publishing does not wait for it.",
      input: eventIdInput, outputSchema: objectOutput, clauses: ["EVENT-006", "CAL-006"],
      run: async args => ({ result: { ...required(await services.eventTypes.getReadiness(args.id)), cardPayments: await cardPayments(services, await eventRecord(services, args.id)) } }),
    }),
    nativeTool({
      ...read, name: "dial.event.preview", title: "Read event preview", description: "Read the native public-shaped event preview with the configured host profile. bookingUrl is the public page, or null while the event is not live.",
      input: eventIdInput, outputSchema: objectOutput, clauses: ["EVENT-001", "PROFILE-001"],
      run: async (args, ctx) => {
        const event = await eventRecord(services, args.id);
        const [eventType, profile] = await Promise.all([services.eventTypes.getEventTypePreview(args.id), services.hostProfile.getProfile(event)]);
        return { result: { profile: required(profile), eventType: required(eventType), bookingUrl: eligibleBookingUrl(ctx.origin, profile, event) } };
      },
    }),
    eventWrite(services, {
      name: "dial.event.publish", title: "Publish event type", description: "Run native live mail/calendar readiness checks and publish the event for real bookings only when its requirements pass. Returns bookingUrl, the public page to share, and cardPayments: whether customers can pay an event with a price.",
      input: eventIdInput, clauses: ["EVENT-001", "EVENT-006", "AVAIL-004"], publicWrite: true,
      items: async (_args, event) => ["Publish this event for real bookings", ...await offerWords(services, event), "Goes up only if mail and calendar are ready"],
      run: async (args, ctx) => {
        const result = await services.eventTypes.publishEventType(args.id);
        if (result.kind === "event_not_found") throw missingEvent();
        if (result.kind === "not_ready") throw new ToolRefusal("event_not_ready", "The event could not be published.", {
          requirements: result.readiness.missing,
          next: "Check dial.event.readiness and resolve the missing requirements before trying again.",
        });
        return { result: { ...result.eventType, bookingUrl: eligibleBookingUrl(ctx.origin, await services.hostProfile.getProfile(), result.eventType), cardPayments: await cardPayments(services, result.eventType) } };
      },
    }),
    eventWrite(services, {
      name: "dial.event.open_requests", title: "Open event for requests", description: "Run native request-opening readiness checks and publish a draft or disabled event in request-only mode. Returns bookingUrl, the public page to share.",
      input: eventIdInput, clauses: ["EVENT-006", "REQUEST-001", "REQUEST-004"], publicWrite: true,
      items: async (_args, event) => ["Publish this event for requests only: clients ask for a time and nothing is booked until it is accepted", ...await offerWords(services, event), "Goes up only if the profile, requests and mail are ready"],
      run: async (args, ctx) => {
        const result = await services.eventTypes.openRequests(args.id);
        if (result.kind === "event_not_found") throw missingEvent();
        if (result.kind === "not_ready") throw new ToolRefusal("event_not_ready", "The event could not be opened for requests.", {
          requirements: result.readiness.missing,
          next: "Check dial.event.readiness and resolve the missing requirements before trying again.",
        });
        return { result: { ...result.eventType, bookingUrl: eligibleBookingUrl(ctx.origin, await services.hostProfile.getProfile(), result.eventType) } };
      },
    }),
    eventWrite(services, {
      name: "dial.event.disable", title: "Disable event type", description: "Disable the native event's public page and future availability while retaining bookings and their history.",
      input: eventIdInput, clauses: ["EVENT-001", "EVENT-005"], items: () => ["Disable this event and its public booking page; retain existing bookings"],
      run: async args => ({ result: required(await services.eventTypes.disableEventType(args.id)) }),
    }),
    eventWrite(services, {
      name: "dial.event.delete", title: "Delete event type", description: "Delete the native event and its offer configuration. Existing bookings retain their native copies, times, management links and history.",
      input: eventIdInput, clauses: ["EVENT-001", "EVENT-005"], destructive: true,
      items: () => ["Delete this event type and its offer configuration; retain existing bookings"],
      run: async args => {
        if (!await services.eventTypes.deleteEventType(args.id)) throw missingEvent();
        return { result: { id: args.id, deleted: true } };
      },
    }),
    ...eventHoursTools(services), ...eventConfigurationTools(services),
  ];
}

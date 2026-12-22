import { z } from "zod";
import type { AppServices } from "../core/app/services";
import { minimumSpacing } from "../core/features/booking-links/offered-times";
import { offerableEvent, offerRevision } from "../core/features/booking-links/prospect";
import { nativeTool, objectOutput, required, standard } from "./native-tool";
import { currentOffer } from "./offer-access";
import { bookingReadClass } from "./booking-native-state";
import { refusal } from "./refusals";
import { theirEvents } from "./scheduling-access";
import { personInput } from "./whose";

const lookup = z.object({ id: z.string().regex(/^[0-9A-Z]{26}$/).optional(), creationKey: z.string().min(1).max(200).optional() })
  .strict().refine(args => Boolean(args.id) !== Boolean(args.creationKey))
  .transform(args => args.id ? { id: args.id } : { creationKey: args.creationKey! });

export function offerReads(services: AppServices) {
  return [
    nativeTool({
      name: "dial.booking_links.events", title: "Find events for offered times",
      description: "List one host's published free events with immediate confirmation. Read default-duration slots with dial.availability.slots and space starts by at least minimumSpacingMinutes.",
      scope: "dial:offer-read", readOnly: true, input: z.object({ person: personInput }).strict(), outputSchema: objectOutput,
      classes: ["standard"], clauses: ["LINK-002", "EVENT-002"], classify: () => standard(),
      async run(_args, ctx) {
        const host = required(await services.hostProfile.getProfile({ person: ctx.whose ?? undefined }));
        const rows = await ctx.db.prepare(`SELECT e.id FROM event_types e WHERE ${offerableEvent}`).all<{ id: string }>();
        const allowed = new Set(rows.results.map(row => row.id)), theirs = await theirEvents(ctx.db, ctx.whose);
        const events = [];
        for (const event of await services.eventTypes.listEventTypes()) {
          if (!allowed.has(event.id) || !theirs(event.id) || event.status !== "published" || event.requestOnly) continue;
          events.push({ eventTypeId: event.id, title: event.title, revision: await offerRevision(event, host),
            durationMinutes: event.durationMinutes, groupCapacity: event.groupCapacity ?? null,
            minimumSpacingMinutes: minimumSpacing(event), lockedTimezone: event.bookingPolicy?.lockedTimezone ?? null });
        }
        return { result: { hostId: host.id, hostTimezone: host.timezone, events } };
      },
    }),
    nativeTool({
      name: "dial.booking_links.outcome", title: "Check the outcome of an offer",
      description: "Use id or the original creationKey to reconcile uncertainty. Find the current booking through this exact link. No delivery, attendance or revenue inferred.",
      scope: "dial:offer-read", readOnly: true, input: lookup, outputSchema: objectOutput,
      classes: ["sensitive"], clauses: ["LINK-001", "LINK-002", "AGENT-001"], classify: () => bookingReadClass(),
      target: async (args, ctx) => ({ kind: "booking_link", id: (await currentOffer(services, ctx, lookup.parse(args))).link.id }),
      async run(args, ctx) {
        const { link, state, bound } = await currentOffer(services, ctx, args);
        const booking = link.consumedBookingId ? await services.bookings.getForOperator(link.consumedBookingId) : null;
        if (booking && (booking.eventTypeId !== link.eventTypeId || bound.identity !== (await services.bookingLinks.bindRecipient({
          name: booking.inviteeName, email: booking.inviteeEmail,
        })).identity)) throw refusal("not_found");
        return { result: { id: link.id, eventTypeId: link.eventTypeId, state, expiresAt: link.expiresAt,
          holdUntil: link.holdUntil, consumedAt: link.consumedAt, dispatch: "none", delivery: "unknown", revenue: "unknown",
          response: booking ? "booked" : "unknown", booking: booking ? { id: booking.id, state: booking.state,
            occurrence: { id: booking.occurrence.id, startAt: booking.occurrence.startAt, endAt: booking.occurrence.endAt } } : null } };
      },
    }),
  ];
}

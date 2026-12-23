import { z } from "zod";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { AppServices } from "../core/app/services";
import { nativeEvent } from "../core/features/bookings/delegation";
import { issueBookingLink, offeredTimes, overlappingTimes } from "../core/features/booking-links/offered-times";
import { maxOfferedStarts } from "../core/features/booking-links/types";
import { stateDigest } from "./booking-native-state";
import { bookingInstant } from "./booking-schemas";
import { liveGrant, offerEvent, principal } from "./offer-access";
import { external, live, nativeTool, objectOutput, required } from "./native-tool";
import { refusal } from "./refusals";
import { personName } from "../core/shared/one-line";

const prospect = z.object({ name: personName(), email: z.string().trim().email().max(320) }).strict();
const tag = z.string().regex(/^[a-f0-9]{64}$/);
const recipient = z.object({ address: tag, domain: tag, identity: tag }).strict();
const offerInput = z.object({
  hostId: z.string().length(26), eventTypeId: z.string().regex(/^[0-9A-Z]{26}$/),
  revision: z.string().regex(/^[\w-]{43}$/), offeredStarts: z.array(bookingInstant).min(1).max(maxOfferedStarts),
  prospect, holdHours: z.number().int().min(0).max(168).default(48), expiresAt: bookingInstant.optional(),
  send: z.never().optional(), notify: z.never().optional(), overrideNoticeAndHorizon: z.never().optional(),
  teamId: z.never().optional(), overrides: z.never().optional(),
}).strict();

export function offerTool(services: AppServices, mode: "three" | "variable"): ToolDefinition {
  // Keep the signed three-start grant and pending approvals on their original contract.
  const variable = mode === "variable";
  const input = variable ? offerInput : offerInput.extend({ offeredStarts: z.array(bookingInstant).length(3) });
  const count = variable ? `1–${maxOfferedStarts}` : "exactly three";
  // The wire accepts only a name and address. After the door validates and
  // digests that exact request, replace the private field before any pending
  // arguments can be saved. Approvals resume with just the opaque bindings.
  const command = nativeTool({
    name: variable ? "dial.booking_links.offer_times" : "dial.booking_links.offer",
    title: `Offer ${count} meeting times to one prospect`,
    description: `Use hostId, eventTypeId and revision from dial.booking_links.events and ${count} available starts from dial.availability.slots. Respect minimumSpacingMinutes. Single use by the named prospect. Hold and expiry default to 48 hours. No dispatch. Retrieve privately with dial.booking_links.handoff.`,
    scope: variable ? "dial:offer-times" : "dial:offer", readOnly: false, input: input.extend({ prospect: recipient }), outputSchema: objectOutput,
    classes: ["access", "sensitive", "live", "external"], clauses: ["LINK-001", "LINK-002", "AUTH-007", "AGENT-001"],
    target: args => ({ kind: "event", id: String(args.eventTypeId) }),
    async authorize(args, ctx) {
      required(await nativeEvent(ctx.db, args.eventTypeId));
      const host = await services.hostProfile.getProfile(await services.eventTypes.getEventType(args.eventTypeId));
      if (!ctx.consent || host?.id !== args.hostId) throw refusal("not_found");
    },
    async authority(args, ctx) {
      for (const subject of [ctx.person.email, ctx.person.id, ctx.agent.id]) {
        if (await services.bookingLinks.recipientIs(args.prospect, subject)) return { subject, widens: true };
      }
      return { subject: args.prospect.identity, widens: true };
    },
    classify: args => [
      { class: "access", facts: { measure: 1, direction: "widens" } },
      { class: "sensitive", facts: { measure: 1, kind: "prospect" } },
      live(args.holdHours ? "booking availability" : "private booking page"), external(1, "new"),
    ],
    revisionType: "string", revision: async (args, ctx) => (await offerEvent(services, ctx, args.eventTypeId, args.hostId)).revision,
    async summary(args, ctx) {
      const { event, host, revision } = await offerEvent(services, ctx, args.eventTypeId, args.hostId, args.revision);
      if (overlappingTimes(event, args.offeredStarts))
        throw new ToolRefusal("overlapping_times", "Choose distinct times with room for the meeting and both buffers.");
      if (args.expiresAt && Date.parse(args.expiresAt) <= ctx.now())
        throw new ToolRefusal("invalid_expiry", "Choose a future expiry.");
      const reference = await stateDigest([ctx.operationId, args.prospect.identity]);
      return { target: { id: event.id, name: event.title }, items: [
        `Recipient reference ${reference}`,
        `One named recipient, no dispatch. Host ${host.id} (${host.timezone}).`,
        `Duration ${event.durationMinutes} min. Revision ${revision}.`, ...args.offeredStarts,
        `Hold ${args.holdHours} hours. Expires ${args.expiresAt ?? "48 hours after creation"}.`,
      ] };
    },
    async run(args, ctx) {
      const { event, host, revision } = await offerEvent(services, ctx, args.eventTypeId, args.hostId, args.revision);
      if (overlappingTimes(event, args.offeredStarts)) throw refusal("slot_invalid");
      const request = offeredTimes(event.id, args.offeredStarts, args.holdHours, args.expiresAt);
      const admission = liveGrant(ctx);
      const restrictions = await services.bookingLinks.restrictions(args.prospect);
      if (!restrictions) throw refusal("blocked");
      const result = await issueBookingLink(services, request, {
        principal: principal(ctx), recipient: args.prospect, host, revision, creationKey: required(ctx.idempotencyKey),
        admission: { sql: `${admission.sql} AND ${restrictions.sql}`, params: [...admission.params, ...restrictions.params] },
      });
      if (result.kind === "slot_taken") throw new ToolRefusal("slot_unavailable", "Availability or permission changed. Refresh before offering again.");
      if (result.kind === "invalid_expiry") throw new ToolRefusal("invalid_expiry", "Choose a future expiry.");
      if (result.kind !== "created") throw refusal("event_unavailable");
      ctx.emit("dial.booking_link.offered", `dial://booking-links/${result.id}`);
      return { result: { id: result.id, eventTypeId: event.id, offeredStarts: args.offeredStarts, expiresAt: request.expiresAt,
        holdHours: args.holdHours, accepted: true, dispatch: "none" } };
    },
  });
  const schema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" });
  delete schema.$schema;
  command.inputSchema = schema as typeof command.inputSchema;
  const bind = async (args: Record<string, unknown>) => {
    const raw = prospect.safeParse(args.prospect);
    if (raw.success) args.prospect = await services.bookingLinks.bindRecipient(raw.data);
  };
  // A paused or unset door may classify a refusal before authorization.
  return {
    ...command,
    async authorize(args, ctx) {
      await bind(args);
      await command.authorize!(args, ctx);
    },
    async classify(...params) {
      await bind(params[0]);
      return command.classify(...params);
    },
  };
}

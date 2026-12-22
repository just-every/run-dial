import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { BookingRecord } from "../core/features/bookings";
import { nativeBooking, nativeEvent } from "../core/features/bookings/delegation";
import { attributionSchema, cleanAttribution } from "../core/features/bookings/link-context";
import { bookingCreate, bookingId, cancellation, reschedule } from "./booking-schemas";
import { bookingReadClass, stateDigest } from "./booking-native-state";
import { live, nativeTool, objectOutput, required, type ToolContext } from "./native-tool";

const current = bookingId.extend({ occurrenceId: z.string().length(26) });
const noSend = { hostId: z.never().optional(), teamId: z.never().optional(), notify: z.literal(false).optional(), send: z.literal(false).optional(), refund: z.never().optional() };
const create = bookingCreate.extend({ ...noSend, requestId: z.never().optional(), idempotencyKey: z.never().optional(),
  attribution: attributionSchema.optional(),
  overrideNoticeAndHorizon: z.literal(false).default(false) });
const move = current.extend({ ...noSend, startAt: reschedule.shape.startAt, reason: reschedule.shape.reason,
  inviteeTimezone: reschedule.shape.inviteeTimezone, durationMinutes: reschedule.shape.durationMinutes,
  overridePublishedAvailability: z.literal(false).default(false) });
const cancel = current.extend({ ...noSend, reason: cancellation.shape.reason });
const attendance = current.extend({ status: z.enum(["attended", "no_show"]), note: z.string().trim().max(4000).default(""),
  previousMarkedAt: z.string().datetime().nullable() });

const grant = (ctx: ToolContext, eventId: string) => ({ eventId, operationId: ctx.operationId, operatorId: ctx.person.id });
const scheduling = () => [live("Dial bookings"), ...bookingReadClass()];
const receipt = (booking: BookingRecord, ctx: ToolContext) => {
  const { id, state, occurrence, attendance } = booking;
  return { result: { id, state, occurrence: { id: occurrence.id, startAt: occurrence.startAt, endAt: occurrence.endAt },
    attendance: attendance ? { status: attendance.status, markedAt: attendance.markedAt } : null, preparedBy: ctx.actor } };
};

export function bookingActions(services: AppServices): ToolDefinition[] {
  const published = async (id: string) => {
    const event = required(await services.eventTypes.getEventType(id));
    if (event.status !== "published" || event.requestOnly) throw refusal("event_unavailable");
    if (required(await services.bookings.approvalSettings(id)).required) throw new ToolRefusal("host_approval_required", "The host must approve bookings for this event.", {
      next: "Have the invitee request approval through the booking page or refer an existing booking to its host.",
    });
    if (await services.payments.quote(id, event.durationMinutes)) throw refusal("payment_required");
    return event;
  };
  const existing = async (args: z.output<typeof current>, ctx: ToolContext) => {
    required(await nativeBooking(ctx.db, args.id));
    const booking = required(await services.bookings.getForOperator(args.id));
    if (booking.occurrence.id !== args.occurrenceId || booking.state === "cancelled") throw refusal("revision_conflict");
    return { ...grant(ctx, required(booking.eventTypeId)), booking };
  };
  const change = async (args: z.output<typeof current>, ctx: ToolContext) => {
    const record = await existing(args, ctx);
    const { booking } = record;
    if (booking.payment || booking.money) throw refusal("payment_required");
    if (booking.calendarState !== "not_required") throw new ToolRefusal("calendar_write_required", "Changing this booking requires a calendar update.", {
      next: "Have the host change the booking in Dial so the calendar stays in sync.",
    });
    if (booking.imported || Date.parse(booking.occurrence.startAt) <= ctx.now() || booking.rescheduleRequest?.state === "open")
      throw refusal("not_available");
    return record;
  };
  const write = {
    readOnly: false, outputSchema: objectOutput, revisionType: "string" as const,
    authorize: async (args: z.output<typeof current>, ctx: ToolContext) => { required(await nativeBooking(ctx.db, args.id)); },
    target: (args: Record<string, unknown>) => ({ kind: "booking", id: String(args.id) }),
    revision: async (args: z.output<typeof current>, ctx: ToolContext) => stateDigest((await existing(args, ctx)).booking),
  };
  const summary = async (args: z.output<typeof current>, ctx: ToolContext, items: string[]) => {
    const { booking } = await existing(args, ctx);
    return { target: { id: booking.id, name: booking.eventTitle, email: booking.inviteeEmail },
      items: [booking.occurrence.id, booking.occurrence.startAt, ...items, "No mail or calendar write."] };
  };
  return [
    nativeTool({
      name: "dial.bookings.create", title: "Book a time without sending", scope: "dial:book", readOnly: false,
      description: "Book an agreed slot on a published free event. Supply the visitor's choices. In attribution, say where the call came from (source or utm_source and so on), or repeat the original booking's when you replace it, or reports count it as untagged. No override, approval bypass, payment, notification or calendar write. Returns the booking and occurrence IDs.",
      input: create, outputSchema: objectOutput, classes: ["live", "sensitive"], clauses: ["BOOK-001", "BOOK-002", "BOOK-012", "AGENT-001"],
      authorize: async (args, ctx) => { required(await nativeEvent(ctx.db, args.eventTypeId)); },
      target: args => ({ kind: "event", id: String(args.eventTypeId) }),
      classify: scheduling, revisionType: "string", revision: async args => (await published(args.eventTypeId)).updatedAt,
      async summary(args) {
        const event = await published(args.eventTypeId);
        return { target: { id: event.id, name: event.title, email: args.email },
          items: [`Book without sending at ${args.startAt} for ${args.durationMinutes ?? event.durationMinutes} minutes`, JSON.stringify(args)] };
      },
      async run(args, ctx) {
        await published(args.eventTypeId);
        const result = await services.bookings.createForOperator({ ...args, attribution: cleanAttribution(args.attribution), operatorId: ctx.person.id,
          idempotencyKey: "agent:" + await stateDigest([ctx.agent.id, ctx.consent, ctx.idempotencyKey]) }, grant(ctx, args.eventTypeId));
        if (!("booking" in result)) throw refusal(result.kind);
        return receipt(result.booking, ctx);
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.reschedule", title: "Move a booking without sending", scope: "dial:reschedule",
      description: "Move the current occurrence to a freshly checked slot. Retain the visitor's duration, timezone, location, answers and private link. No notification or calendar write.",
      input: move, classes: ["live", "sensitive"], clauses: ["BOOK-001", "BOOK-009", "BOOK-010", "AGENT-001"], classify: scheduling,
      summary: (args, ctx) => summary(args, ctx, [`Move to ${args.startAt}`, args.reason ?? ""]),
      async run(args, ctx) {
        const delegated = await change(args, ctx);
        await published(delegated.eventId);
        if (delegated.booking.changePolicy?.rescheduleReason) throw refusal("policy_blocked");
        if (args.inviteeTimezone !== delegated.booking.inviteeTimezone ||
          args.durationMinutes !== undefined && args.durationMinutes !== delegated.booking.durationMinutes) throw new ToolRefusal("visitor_choice_changed", "The proposed move changes the invitee's duration or time zone.", {
            next: "Use the original durationMinutes and inviteeTimezone from dial.bookings.read.",
          });
        const result = await services.bookings.rescheduleForOperator({ ...args, operatorId: ctx.person.id }, delegated);
        if (result.kind !== "rescheduled") throw refusal(result.kind);
        return receipt(result.booking, ctx);
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.cancel", title: "Cancel a booking without sending", scope: "dial:cancel",
      description: "Cancel a current future booking and release its claim. No notification, calendar write, fee or refund.",
      input: cancel, classes: ["live", "sensitive"], clauses: ["BOOK-008", "BOOK-010", "AGENT-001"], classify: scheduling,
      summary: (args, ctx) => summary(args, ctx, ["Cancel this booking", args.reason ?? ""]),
      async run(args, ctx) {
        const delegated = await change(args, ctx);
        if (delegated.booking.changePolicy?.cancellationReason) throw refusal("policy_blocked");
        const booking = await services.bookings.cancelDelegated(delegated.booking, delegated, args.reason);
        if (!booking) throw refusal("not_available");
        return receipt(booking, ctx);
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.attendance", title: "Mark or correct attendance", scope: "dial:attendance",
      description: "Record evidence after the current occurrence ends. Supply previousMarkedAt as null for an unmarked booking or the current mark time for a correction. No fee, notification or calendar change.",
      input: attendance, classes: ["standard", "sensitive"], clauses: ["BOOK-011", "AGENT-001"],
      classify: () => [{ class: "standard", facts: { measure: 1 } }, ...bookingReadClass()],
      summary: (args, ctx) => summary(args, ctx, [`Record ${args.status} replacing ${args.previousMarkedAt ?? "unmarked"}`, args.note]),
      async run(args, ctx) {
        const delegated = await existing(args, ctx);
        if ((delegated.booking.attendance?.markedAt ?? null) !== args.previousMarkedAt) throw refusal("revision_conflict");
        const result = await services.bookings.markAttendance(args.id, ctx.person.id, args.status, args.note, delegated);
        if (result.kind !== "marked") throw refusal(result.kind);
        return receipt(required(result.booking), ctx);
      },
    }),
  ];
}

import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { BookingRecord } from "../core/features/bookings";
import { delegatedObligation, nativeBooking, nativeEvent } from "../core/features/bookings/delegation";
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

const grant = (ctx: ToolContext, eventId: string | null) => ({ eventId, operationId: ctx.operationId, operatorId: ctx.person.id });
const scheduling = () => [live("Dial bookings"), ...bookingReadClass()];
const receipt = (booking: BookingRecord, ctx: ToolContext, notices?: ReturnType<typeof unsent>) => {
  const { id, state, occurrence, attendance } = booking;
  return { result: { id, state, occurrence: { id: occurrence.id, startAt: occurrence.startAt, endAt: occurrence.endAt },
    attendance: attendance ? { status: attendance.status, markedAt: attendance.markedAt } : null, ...(notices ? { notices } : {}), preparedBy: ctx.actor } };
};

/** The invitee's own link does the whole change: calendar, notices and reminders. Only an accepted email proves they hold it. */
const holdsManageLink = (booking: BookingRecord) => booking.deliveries.some(delivery => delivery.kind === "mail_send" &&
  delivery.recipientRole === "invitee" && delivery.noticeKind === "confirmation" && delivery.state === "succeeded" && !delivery.confirmationSuppressed);
const changeInDial = (booking: BookingRecord, action: "reschedule" | "cancel", stopped: boolean) => {
  if (stopped) return `Do not write to the invitee. Dial's email to this address is stopped. Have the host ${action} the booking in Dial, which updates any connected calendar and sends the invitee nothing.`;
  const blocked = action === "reschedule" ? booking.changePolicy?.rescheduleReason : booking.changePolicy?.cancellationReason;
  return holdsManageLink(booking) && !blocked
    ? `Ask the invitee to ${action} with the manage link in their confirmation email. Dial then updates any connected calendar${action === "reschedule" ? ", resets the reminders" : ""} and sends the notices. Confirm the result with dial.bookings.read. Otherwise the host changes it in Dial.`
    : `Have the host ${action} the booking in Dial, which updates any connected calendar and sends the notices.`;
};
const offerInstead = "Send the invitee the time to confirm: dial.booking_links.offer_times with the agreed start, then dial.booking_links.handoff. Add any attribution to that private link as query parameters, such as utm_source. Their confirmation books it with any calendar entry, notices and reminders. Check it with dial.booking_links.outcome.";
const obligations = {
  calendar: ["calendar_write_required", "Dial must also write this booking to the connected calendar, which this tool never does."],
  webhook: ["webhook_required", "An enabled webhook must also report this booking change, which this tool never does."],
  workflow: ["workflow_required", "An enabled workflow must also run for this booking, which this tool never does."],
} as const;
/** What Dial left undone, so nobody assumes that the invitee was told. */
const unsent = (action: "book" | "move" | "cancel", stopped = false, before?: BookingRecord) => {
  const emailed = Boolean(before && holdsManageLink(before));
  return { sent: false, remindersScheduled: false, inviteeHasEarlierConfirmation: emailed, contactStopped: stopped,
    next: stopped ? "Do not write to the invitee. Dial's email to this address is stopped. Tell the host that Dial sent no notice, and leave any contact to them."
      : action === "book" ? "Tell the invitee the time yourself. Dial has sent no confirmation and will send no reminder."
      : emailed ? `Tell the invitee yourself now. Their confirmation email still shows the booking as it was${action === "move" ? ", and Dial will send no reminder for the new time" : ""}.`
      : `Tell the invitee yourself. Dial sends no notice of this change${action === "move" ? " and no reminder for the new time" : ""}.` };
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
    // A booking moved in from another scheduler can have no event type here; it is still this host's.
    return { ...grant(ctx, booking.imported ? booking.eventTypeId ?? null : required(booking.eventTypeId)), booking };
  };
  const contactStopped = (booking: BookingRecord) => services.publicAbuse.contactStopped(booking.inviteeEmail);
  // The guarded write answers only that it did not win. Say why when follow-on work is the reason.
  const blockedBy = async (eventId: string | null, action: Parameters<typeof delegatedObligation>[2], next: string, ctx: ToolContext) => {
    if (!eventId) return;
    const obligation = await delegatedObligation(ctx.db, eventId, action);
    if (!obligation) return;
    const [code, message] = obligations[obligation];
    throw new ToolRefusal(code, message, { next });
  };
  const change = async (args: z.output<typeof current>, ctx: ToolContext, action: "reschedule" | "cancel") => {
    const record = await existing(args, ctx);
    const { booking } = record;
    if (booking.payment || booking.money) throw refusal("payment_required");
    if (booking.imported && Date.parse(booking.occurrence.startAt) > ctx.now()) throw refusal("moved_in_booking");
    if (booking.imported || Date.parse(booking.occurrence.startAt) <= ctx.now() || booking.rescheduleRequest?.state === "open")
      throw refusal("not_available");
    if (booking.calendarState !== "not_required")
      throw new ToolRefusal("calendar_write_required", "Changing this booking requires a calendar update.", { next: changeInDial(booking, action, await contactStopped(booking)) });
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
      description: "Book an agreed slot on a published free event. Supply the visitor's choices. In attribution, say where the call came from (source or utm_source and so on), or repeat the original booking's when you replace it, or reports count it as untagged. No override, approval bypass, payment, notification, reminder or calendar write. To have Dial confirm, remind and write the calendar, offer the time with dial.booking_links.offer_times instead. Returns the booking and occurrence IDs.",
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
        if (!("booking" in result)) {
          if (result.kind === "calendar_unavailable" || result.kind === "slot_taken") await blockedBy(args.eventTypeId, "created", offerInstead, ctx);
          throw refusal(result.kind);
        }
        return receipt(result.booking, ctx, unsent("book", await contactStopped(result.booking)));
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.reschedule", title: "Move a booking without sending", scope: "dial:reschedule",
      description: "Move the current occurrence to a freshly checked slot. Retain the visitor's duration, timezone, location, answers and private link. No notification, reminder or calendar write. An invitee who holds a confirmation email can move the booking with its manage link, and Dial then does all three.",
      input: move, classes: ["live", "sensitive"], clauses: ["BOOK-001", "BOOK-009", "BOOK-010", "AGENT-001"], classify: scheduling,
      summary: (args, ctx) => summary(args, ctx, [`Move to ${args.startAt}`, args.reason ?? ""]),
      async run(args, ctx) {
        const delegated = await change(args, ctx, "reschedule");
        await published(required(delegated.eventId));
        if (delegated.booking.changePolicy?.rescheduleReason) throw refusal("policy_blocked");
        if (args.inviteeTimezone !== delegated.booking.inviteeTimezone ||
          args.durationMinutes !== undefined && args.durationMinutes !== delegated.booking.durationMinutes) throw new ToolRefusal("visitor_choice_changed", "The proposed move changes the invitee's duration or time zone.", {
            next: "Use the original durationMinutes and inviteeTimezone from dial.bookings.read.",
          });
        const result = await services.bookings.rescheduleForOperator({ ...args, operatorId: ctx.person.id }, delegated);
        if (result.kind !== "rescheduled") {
          if (result.kind === "slot_taken") await blockedBy(delegated.eventId, "rescheduled", changeInDial(delegated.booking, "reschedule", await contactStopped(delegated.booking)), ctx);
          throw refusal(result.kind);
        }
        return receipt(result.booking, ctx, unsent("move", await contactStopped(delegated.booking), delegated.booking));
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.cancel", title: "Cancel a booking without sending", scope: "dial:cancel",
      description: "Cancel a current future booking and release its claim. No notification, calendar write, fee or refund. An invitee who holds a confirmation email can cancel with its manage link, and Dial then sends the notices.",
      input: cancel, classes: ["live", "sensitive"], clauses: ["BOOK-008", "BOOK-010", "AGENT-001"], classify: scheduling,
      summary: (args, ctx) => summary(args, ctx, ["Cancel this booking", args.reason ?? ""]),
      async run(args, ctx) {
        const delegated = await change(args, ctx, "cancel");
        if (delegated.booking.changePolicy?.cancellationReason) throw refusal("policy_blocked");
        const booking = await services.bookings.cancelDelegated(delegated.booking, delegated, args.reason);
        if (!booking) {
          await blockedBy(delegated.eventId, "canceled", changeInDial(delegated.booking, "cancel", await contactStopped(delegated.booking)), ctx);
          throw refusal("not_available");
        }
        return receipt(booking, ctx, unsent("cancel", await contactStopped(delegated.booking), delegated.booking));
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
        if (result.kind !== "marked") {
          if (result.kind === "not_found") await blockedBy(delegated.eventId, args.status === "attended" ? "attendance" : "no-show",
            "Have the host mark attendance in Dial, which reports it to the webhook.", ctx);
          throw refusal(result.kind);
        }
        return receipt(required(result.booking), ctx);
      },
    }),
  ];
}

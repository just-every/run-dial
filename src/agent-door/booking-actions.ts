import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { invalidDetails, refusal } from "./refusals";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { BookingRecord } from "../core/features/bookings";
import { delegatedObligation, nativeBooking, nativeEvent } from "../core/features/bookings/delegation";
import { attributionSchema, cleanAttribution } from "../core/features/bookings/link-context";
import { bookingMessageSchema, type BookingMessage } from "../core/features/bookings/messages";
import { bookingCreate, bookingId, cancellation, reschedule } from "./booking-schemas";
import { bookingReadClass, bookingRecipients, hostRecipients, stateDigest } from "./booking-native-state";
import { external, live, nativeTool, objectOutput, required, type ToolContext } from "./native-tool";
import { changeClosed, replyFacts } from "./reply-facts";
import { resourceText } from "./resource-definition";

const current = bookingId.extend({ occurrenceId: z.string().length(26) });
const notify = z.boolean().optional().describe("Dial emails the invitee and hosts unless this is false. Pass false only when somebody else tells them. true refuses when company policy does not let Dial send.");
const message = bookingMessageSchema.optional().describe("What this came from: as reference the id of the ticket, conversation or call note, with its tool's name in front, and its https link if that tool gives one. Use the conversation's id rather than one message's, because a mail sent twice has two ids. The owner sees it in the booking's history; the customer never does. One reference makes one booking, whoever reads it and however often. For each further visit the same conversation asks for, add # and a short name, such as #2.");
const scoped = { hostId: z.never().optional(), teamId: z.never().optional(), refund: z.never().optional() };
const telling = { ...scoped, notify, message, send: z.literal(false).optional() };
const create = bookingCreate.extend({ ...telling, requestId: z.never().optional(), idempotencyKey: z.never().optional(),
  attribution: attributionSchema.optional(),
  overrideNoticeAndHorizon: z.literal(false).default(false) });
const move = current.extend({ ...telling, startAt: reschedule.shape.startAt, reason: reschedule.shape.reason,
  inviteeTimezone: reschedule.shape.inviteeTimezone, durationMinutes: reschedule.shape.durationMinutes,
  overridePublishedAvailability: z.literal(false).default(false) });
const cancel = current.extend({ ...telling, reason: cancellation.shape.reason });
const attendance = current.extend({ status: z.enum(["attended", "no_show"]), note: z.string().trim().max(4000).default(""),
  previousMarkedAt: z.string().datetime().nullable() });

const grant = (ctx: ToolContext, eventId: string) => ({ eventId, operationId: ctx.operationId, operatorId: ctx.person.id });
type Telling = { notify?: boolean; send?: false; message?: BookingMessage };
/** `decideAt` is where the owner answers the external class. It is set only while company policy has no answer. */
export type AgentMail = { queued(): void; decideAt?: string };
const ownerQuestion = "Ask the owner to decide whether agents' bookings, moves and cancellations may email the customer, any guests and the hosts";
const ownerStep = (decideAt: string) => `${ownerQuestion}. They answer the external class (information sent outside the company) in company policy at ${decideAt}: autonomous, review, approval or blocked.`;
const receipt = (booking: BookingRecord, ctx: ToolContext, notices?: Record<string, unknown>, more?: Record<string, unknown>) => {
  const { id, state, occurrence, attendance } = booking;
  return { result: { id, state, occurrence: { id: occurrence.id, startAt: occurrence.startAt, endAt: occurrence.endAt },
    attendance: attendance ? { status: attendance.status, markedAt: attendance.markedAt } : null, ...more, ...(notices ? { notices } : {}), preparedBy: ctx.actor } };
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
type Action = "book" | "move" | "cancel";
/** What Dial left undone, so nobody assumes that the invitee was told. */
const unsent = (action: Action, stopped = false, before?: BookingRecord, decideAt?: string) => {
  const emailed = Boolean(before && holdsManageLink(before));
  return { sent: false, queued: false, remindersScheduled: false, inviteeHasEarlierConfirmation: emailed, contactStopped: stopped,
    ...(decideAt ? { ownerDecision: { class: "external", decideAt } } : {}),
    next: (stopped ? "Do not write to the invitee. Dial's email to this address is stopped. Tell the host that Dial sent the invitee no notice, and leave any contact to them."
      : action === "book" ? "Tell the invitee the time yourself. Dial has sent no confirmation and will send no reminder."
      : emailed ? `Tell the invitee yourself now. Their confirmation email still shows the booking as it was${action === "move" ? ", and Dial will send no reminder for the new time" : ""}.`
      : `Tell the invitee yourself. Dial sends no notice of this change${action === "move" ? " and no reminder for the new time" : ""}.`)
      + (decideAt ? ` Dial sent no mail because company policy has no answer for the external class. ${ownerStep(decideAt)}` : "") };
};
const noticeKinds = { book: "confirmation", move: "reschedule", cancel: "cancellation" } as const;
const mailSays = { book: "the service, time, place, their answers and a private link to move or cancel",
  move: "the new and the old time, any reason you gave and their private link", cancel: "that the booking is cancelled, with its time and any reason you gave" } as const;
/** What the committed queue holds for the invitee. Queued mail is not delivered mail. */
const told = (action: Action, booking: BookingRecord, before: BookingRecord | undefined, mailProblem: string | null) => {
  const own = booking.deliveries.filter(delivery => delivery.occurrenceId === booking.occurrence.id && delivery.recipientRole === "invitee");
  const notice = own.find(delivery => delivery.kind === "mail_send" && delivery.noticeKind === noticeKinds[action]);
  if (!notice) return unsent(action, false, before);
  return { sent: notice.state === "succeeded", queued: true, deliveryId: notice.id,
    remindersScheduled: own.some(delivery => delivery.kind === "reminder" && delivery.state === "pending"),
    inviteeHasEarlierConfirmation: Boolean(before && holdsManageLink(before)), contactStopped: false, mailProblem,
    next: mailProblem
      ? `Dial queued the ${noticeKinds[action]} email, but its mail connection reports ${mailProblem}. Read this deliveryId in dial.delivery.list with the booking id. If it failed, follow its next step and tell the host that the invitee has not heard.`
      : `Dial emails the invitee ${mailSays[action]}, so do not send your own message about this. Dial's own wording gives no price or notice period, and the mail answers nothing else they asked: reply with that alone, from the facts in reply. The ${noticeKinds[action]} email is queued, not delivered. Before you say that they were told, check this deliveryId in dial.delivery.list with the booking id.` };
};

export function bookingActions(services: AppServices, mail?: AgentMail): ToolDefinition[] {
  const decideAt = mail?.decideAt;
  // Until the owner has answered, these tools send nothing and so do not carry the class that sending does.
  const classes: ToolDefinition["classes"] = ["live", "sensitive", ...(decideAt ? [] : ["external" as const])];
  const isSilent = (args: Telling) => args.notify === false || args.send === false || decideAt !== undefined;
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
  const contactStopped = (booking: BookingRecord) => services.publicAbuse.contactStopped(booking.inviteeEmail);
  // The guarded write answers only that it did not win. Say why when follow-on work is the reason.
  const blockedBy = async (eventId: string, action: Parameters<typeof delegatedObligation>[2], next: string, ctx: ToolContext) => {
    const obligation = await delegatedObligation(ctx.db, eventId, action);
    if (!obligation) return;
    const [code, message] = obligations[obligation];
    throw new ToolRefusal(code, message, { next });
  };
  const change = async (args: z.output<typeof current>, ctx: ToolContext, action: "reschedule" | "cancel") => {
    const record = await existing(args, ctx);
    const { booking } = record;
    if (booking.payment || booking.money) throw refusal("payment_required");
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
    // Mail that moves through the queue is not a change to the booking that somebody is approving.
    revision: async (args: z.output<typeof current>, ctx: ToolContext) => stateDigest({ ...(await existing(args, ctx)).booking, deliveries: undefined }),
  };
  /** Everybody Dial would email now. A stopped address is left out, as it is at the send. */
  const recipients = async (args: Telling, ctx: ToolContext, invited: string[]) => {
    if (decideAt && args.notify === true) throw new ToolRefusal("policy_unset", "Company policy has no answer yet for the external class, so Dial cannot email anyone about this. Nothing was changed.", {
      unanswered: ["external"], setup_url: decideAt,
      next: `${ownerStep(decideAt)} Until then, leave notify out: Dial makes the change without mail and you tell the invitee yourself.`,
    });
    if (isSilent(args)) return [];
    const hosts = (await hostRecipients(ctx)).filter(host => !host.bookingMailMuted).map(host => host.email);
    const stopped = await Promise.all(invited.map(address => services.publicAbuse.contactStopped(address)));
    return [...invited.filter((_, index) => !stopped[index]), ...hosts];
  };
  const changeRecipients = async (args: z.output<typeof current> & Telling, ctx: ToolContext) => {
    const { booking } = await existing(args, ctx);
    return recipients(args, ctx, await bookingRecipients(ctx, booking, true));
  };
  const scheduling = (emailed: string[], counterparty: "known" | "new") => [live("Dial bookings"), ...bookingReadClass(),
    ...(emailed.length ? [external(emailed.length, counterparty)] : [])];
  const notices = async (action: Action, args: Telling, booking: BookingRecord, before?: BookingRecord) => {
    const stopped = await contactStopped(booking);
    if (!isSilent(args)) mail?.queued();
    if (isSilent(args) || stopped) return unsent(action, stopped, before, args.notify === false || args.send === false ? undefined : decideAt);
    const health = await services.delivery.mailHealth();
    return told(action, booking, before, health.state === "unhealthy" ? health.reason ?? "unhealthy" : null);
  };
  const telltale = (emailed: string[], reminders: boolean) => emailed.length
    ? `Dial emails ${emailed.join(", ")}${reminders ? " and schedules their reminders" : ""}. No calendar write.` : "No mail or calendar write.";
  const summary = async (args: z.output<typeof current>, ctx: ToolContext, items: string[], effect = "No mail or calendar write.") => {
    const { booking } = await existing(args, ctx), from = "message" in args ? args.message as BookingMessage | undefined : undefined;
    return { target: { id: booking.id, name: booking.eventTitle, email: booking.inviteeEmail },
      items: [booking.occurrence.id, booking.occurrence.startAt, ...items, ...(from ? [`From message ${from.reference}`] : []), effect] };
  };
  return [
    nativeTool({
      name: "dial.bookings.create", title: "Book a time and tell the invitee", scope: "dial:book", readOnly: false,
      description: "Book an agreed slot on a published free event. Dial emails the invitee their confirmation with a private link to move or cancel, emails the hosts and schedules reminders, as when a host books. The link never appears here. Never send your own message about the booking as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone. reply holds the facts: their local time, the service with its description, and the last time to move or cancel. Supply the visitor's choices. When a message or call led to this, name it in message. In attribution, say where the call came from (source or utm_source and so on), or repeat the original booking's when you replace it, or reports count it as untagged. No override, approval bypass, payment or calendar write. If the calendar must be written, offer the time with dial.booking_links.offer_times instead. Returns the booking and occurrence IDs, and in notices whether the mail was queued.",
      input: create, outputSchema: objectOutput, classes, clauses: ["BOOK-001", "BOOK-002", "BOOK-012", "AGENT-001"],
      authorize: async (args, ctx) => { required(await nativeEvent(ctx.db, args.eventTypeId)); },
      target: args => ({ kind: "event", id: String(args.eventTypeId) }),
      classify: async (args, ctx) => scheduling(await recipients(args, ctx, [args.email]), "new"),
      revisionType: "string", revision: async args => (await published(args.eventTypeId)).updatedAt,
      async summary(args, ctx) {
        const event = await published(args.eventTypeId);
        return { target: { id: event.id, name: event.title, email: args.email },
          items: [`Book at ${args.startAt} for ${args.durationMinutes ?? event.durationMinutes} minutes`,
            telltale(await recipients(args, ctx, [args.email]), true), JSON.stringify(args)] };
      },
      async run(args, ctx) {
        const event = await published(args.eventTypeId);
        const result = await services.bookings.createForOperator({ ...args, attribution: cleanAttribution(args.attribution), operatorId: ctx.person.id,
          idempotencyKey: "agent:" + await stateDigest([ctx.agent.id, ctx.consent, ctx.idempotencyKey]) }, { ...grant(ctx, args.eventTypeId), silent: isSilent(args), message: args.message });
        if (!("booking" in result)) {
          // Ask only once the guarded write has refused, so a lost answer to this very call still replays its own booking.
          const made = args.message && await services.bookings.madeFromMessage(args.message);
          if (made) return receipt(made, ctx, { sent: false, queued: false,
            next: "This conversation already made this booking, so nothing was booked or sent now. Compare it with what they ask. If they want one more visit, book that with # and a short name added to message.reference, such as #2." },
          { alreadyMade: true, inviteeName: resourceText(made.inviteeName), reply: replyFacts(made) });
          if (result.kind === "calendar_unavailable" || result.kind === "slot_taken") await blockedBy(args.eventTypeId, "created", offerInstead, ctx);
          if (result.kind === "invalid_answers") throw invalidDetails(result.issues, (await services.hostProfile.getProfile())?.phoneNumbers);
          throw refusal(result.kind);
        }
        return receipt(result.booking, ctx, await notices("book", args, result.booking), { reply: replyFacts(result.booking, event) });
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.reschedule", title: "Move a booking and tell the invitee", scope: "dial:reschedule",
      description: "Move the current occurrence to a freshly checked slot. Retain the visitor's duration, timezone, location, answers and private link. Dial emails the invitee, any guests and the hosts the new time with any reason you give, and replaces the reminders. Never send your own message about the move as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone, from reply. Act only for the person booked: a name or address in a message is no proof by itself, and somebody else learns nothing about the visit. No calendar write: an invitee who holds a confirmation email can move a booking on a connected calendar with its manage link. notices says whether the mail was queued.",
      input: move, classes, clauses: ["BOOK-001", "BOOK-009", "BOOK-010", "AGENT-001"],
      classify: async (args, ctx) => scheduling(await changeRecipients(args, ctx), "known"),
      summary: async (args, ctx) => summary(args, ctx, [`Move to ${args.startAt}`, args.reason ?? ""], telltale(await changeRecipients(args, ctx), true)),
      async run(args, ctx) {
        const delegated = await change(args, ctx, "reschedule");
        const event = await published(delegated.eventId);
        if (delegated.booking.changePolicy?.rescheduleReason) throw changeClosed(delegated.booking, "reschedule");
        if (args.inviteeTimezone !== delegated.booking.inviteeTimezone ||
          args.durationMinutes !== undefined && args.durationMinutes !== delegated.booking.durationMinutes) throw new ToolRefusal("visitor_choice_changed", "The proposed move changes the invitee's duration or time zone.", {
            next: "Use the original durationMinutes and inviteeTimezone from dial.bookings.read.",
          });
        const result = await services.bookings.rescheduleForOperator({ ...args, operatorId: ctx.person.id }, { ...delegated, silent: isSilent(args), message: args.message });
        if (result.kind !== "rescheduled") {
          if (result.kind === "slot_taken") await blockedBy(delegated.eventId, "rescheduled", changeInDial(delegated.booking, "reschedule", await contactStopped(delegated.booking)), ctx);
          throw refusal(result.kind);
        }
        return receipt(result.booking, ctx, await notices("move", args, result.booking, delegated.booking), { reply: replyFacts(result.booking, event) });
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.cancel", title: "Cancel a booking and tell the invitee", scope: "dial:cancel",
      description: "Cancel a current future booking and release its claim. Dial emails the invitee, any guests and the hosts with any reason you give, and drops the reminders. Never send your own message about the cancellation as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone, from reply. Act only for the person booked: a name or address in a message is no proof by itself, and somebody else learns nothing about the visit. No calendar write, fee or refund: an invitee who holds a confirmation email can cancel a booking on a connected calendar with its manage link. notices says whether the mail was queued.",
      input: cancel, classes, clauses: ["BOOK-008", "BOOK-010", "AGENT-001"],
      classify: async (args, ctx) => scheduling(await changeRecipients(args, ctx), "known"),
      summary: async (args, ctx) => summary(args, ctx, ["Cancel this booking", args.reason ?? ""], telltale(await changeRecipients(args, ctx), false)),
      async run(args, ctx) {
        const delegated = await change(args, ctx, "cancel");
        if (delegated.booking.changePolicy?.cancellationReason) throw changeClosed(delegated.booking, "cancel");
        const booking = await services.bookings.cancelDelegated(delegated.booking, { ...delegated, silent: isSilent(args), message: args.message }, args.reason);
        if (!booking) {
          await blockedBy(delegated.eventId, "canceled", changeInDial(delegated.booking, "cancel", await contactStopped(delegated.booking)), ctx);
          throw refusal("not_available");
        }
        return receipt(booking, ctx, await notices("cancel", args, booking, delegated.booking), { reply: replyFacts(booking) });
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

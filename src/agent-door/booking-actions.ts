import { z } from "zod";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { bookingStarted, clientUnclear, invalidDetails, refusal, unavailableTime } from "./refusals";
import { hearsNothing, noAddress } from "../core/shared/no-address";
import { remindersOff } from "../core/shared/set-aside-mail";
import type { PersonRef } from "../core/shared/people-sql";
import type { ToolDefinition } from "../../modules/agent-door/types.ts";
import type { AppServices } from "../core/app/services";
import type { BookingRecord } from "../core/features/bookings";
import type { EventTypeRecord } from "../core/features/event-types";
import type { OperatorBookingCreateResult } from "../core/features/bookings/operator-creation";
import { delegatedObligation, nativeBooking, nativeEvent, type BookingDelegation } from "../core/features/bookings/delegation";
import { attributionSchema, cleanAttribution } from "../core/features/bookings/link-context";
import { bookingMessageSchema, type BookingMessage } from "../core/features/bookings/messages";
import { bookingCreate, bookingId, cancellation, reschedule } from "./booking-schemas";
import { clientMailNames, type BookingMailDraft } from "../core/features/delivery";
import { firstAsk, outgoing, visitTime } from "./client-mail";
import { alreadyMade, madeWords, requireSameClient } from "./message-booking";
import { mailSays, noticeKinds, reasonLine, type Action } from "./mail-says";
import { bookingReadClass, bookingRecipients, bookingTarget, clientWithout, hostRecipients, stateDigest } from "./booking-native-state";
import { external, live, nativeTool, objectOutput, required, standard, type ToolContext } from "./native-tool";
import { changeStanding, hostException, pastLimitItem, withinLimit } from "./host-exception";
import { replyFacts } from "./reply-facts";

const current = bookingId.extend({ occurrenceId: z.string().length(26) });
const notify = z.boolean().optional().describe("Dial emails the invitee and hosts unless this is false. Pass false only when somebody else tells them. true refuses when company policy does not let Dial send.");
const belowNotice = z.boolean().optional().describe("true books a start still to come although it is inside the event's minimum notice, on purpose, and the booking's history says so. Working hours, closures, clashes, limits and the booking horizon still hold.");
const alreadyTookPlace = z.boolean().optional().describe("true writes down a visit that has already started or taken place and was never booked, such as a walk-in. Dial emails nobody and schedules nothing. Opening hours, start times and limits still hold, so give the start nearest to the real one that dial.event.get allows. When it stood beside another visit, add besideAnother. It is not marked attended: do that with dial.bookings.attendance once it has ended.");
const besideAnother = z.boolean().optional().describe("true puts this visit beside another one of the same person on purpose, or writes down that it stood there. Dial shows both as a double place. Without it a taken time is refused, so give it only after that refusal and only when the desk means it. Time held for an offer or a payment, the connected calendar, opening hours and limits still hold for a visit to come.");
const message = bookingMessageSchema.optional().describe("What this came from: as reference the id of the ticket, conversation or call note, with its tool's name in front, and its https link if that tool gives one. Use the conversation's id rather than one message's, because a mail sent twice has two ids. The owner sees it in the booking's history; the customer never does. One reference makes one booking, whoever reads it and however often. For each further visit the same conversation asks for, add # and a short name, such as #2.");
const scoped = { hostId: z.never().optional(), teamId: z.never().optional(), refund: z.never().optional() };
const telling = { ...scoped, notify, message, send: z.literal(false).optional() };
const agreed = z.boolean().optional().describe("true when the host and the client have agreed this time. An event open for requests only takes no other booking, and then any hour may be agreed. Every other event keeps its opening hours. A busy calendar, clashes, limits and notice still hold.");
const create = bookingCreate.extend({ ...telling, idempotencyKey: z.never().optional(),
  requestId: bookingCreate.shape.requestId.describe("The client's time request from dial.requests.list that this agreed time answers. Dial marks it handled, so that nobody answers it again. It says agreed by itself."),
  attribution: attributionSchema.optional(),
  agreed, belowNotice, alreadyTookPlace, besideAnother, overrideNoticeAndHorizon: z.literal(false).default(false) });
const move = current.extend({ ...telling, startAt: reschedule.shape.startAt, reason: reschedule.shape.reason, agreed, belowNotice, besideAnother, hostException,
  toEventTypeId: z.string().length(26).optional().describe("Give the booking to another person: that person's event type, from dial.event.list. Pass the current startAt to keep the time. Leave out to keep the person."),
  inviteeTimezone: reschedule.shape.inviteeTimezone, durationMinutes: reschedule.shape.durationMinutes,
  overridePublishedAvailability: z.literal(false).default(false) });
const cancel = current.extend({ ...telling, reason: cancellation.shape.reason, hostException });
const restReminders = current.extend({ rest: z.boolean().describe("true: nobody is reminded of the visit's present time. false: reminders whose time is still to come go again.") });
const attendance = current.extend({ status: z.enum(["attended", "no_show"]), note: z.string().trim().max(4000).default(""),
  previousMarkedAt: z.string().datetime().nullable() });

const grant = (ctx: ToolContext, eventId: string | null) => ({ eventId, operationId: ctx.operationId, operatorId: ctx.person.id, ...(ctx.standing ? { standing: ctx.standing } : {}) });
type Telling = { notify?: boolean; send?: false; alreadyTookPlace?: boolean; message?: BookingMessage };
/** `decideAt` is where the owner answers the external class. It is set only while company policy has no answer. */
export type AgentMail = { queued(): void; decideAt?: string };
const ownerQuestion = "Ask the owner to decide whether agents' bookings, moves and cancellations may email the customer, any guests and the hosts";
const ownerStep = (decideAt: string) => `${ownerQuestion}. They answer the external class (information sent outside the company) in company policy at ${decideAt}: autonomous, review, approval or blocked.`;
const receipt = (booking: BookingRecord, ctx: ToolContext, notices?: Record<string, unknown>, more?: Record<string, unknown>) => {
  const { id, state, occurrence, attendance } = booking;
  return { result: { id, state, occurrence: { id: occurrence.id, startAt: occurrence.startAt, endAt: occurrence.endAt },
    attendance: attendance ? { status: attendance.status, markedAt: attendance.markedAt } : null, ...clientWithout(booking.inviteeEmail),
    ...(booking.beside ? { beside: booking.beside.map(({ id, startAt, endAt }) => ({ id, startAt, endAt })) } : {}), ...more, ...(notices ? { notices } : {}), preparedBy: ctx.actor } };
};

/** The invitee's own link does the whole change: calendar, notices and reminders. Only an accepted email proves they hold it. */
const holdsManageLink = (booking: BookingRecord) => booking.deliveries.some(delivery => delivery.kind === "mail_send" &&
  delivery.recipientRole === "invitee" && delivery.noticeKind === "confirmation" && delivery.state === "succeeded" && !delivery.confirmationSuppressed);
const changeInDial = (booking: BookingRecord, action: "reschedule" | "cancel", stopped: boolean) => {
  if (noAddress(booking.inviteeEmail)) return `Have the host ${action} the booking in Dial, which updates any connected calendar, and tell the client yourself. ${hearsNothing}`;
  if (stopped) return `Do not write to the invitee. Dial's email to this address is stopped. Have the host ${action} the booking in Dial, which updates any connected calendar and sends the invitee nothing.`;
  const blocked = action === "reschedule" ? booking.changePolicy?.rescheduleReason : booking.changePolicy?.cancellationReason;
  return holdsManageLink(booking) && !blocked
    ? `Ask the invitee to ${action} with the manage link in their confirmation email. Dial then updates any connected calendar${action === "reschedule" ? ", resets the reminders" : ""} and sends the notices. Confirm the result with dial.bookings.read. Otherwise the host changes it in Dial.`
    : `Have the host ${action} the booking in Dial, which updates any connected calendar and sends the notices.`;
};
const offerInstead = "Send the invitee the time to confirm: dial.booking_links.offer_times with the agreed start, then dial.booking_links.handoff. Add any attribution to that private link as query parameters, such as utm_source. Their confirmation books it with any calendar entry, notices and reminders. Check it with dial.booking_links.outcome.";
const bookInDial = "Have the host book it in Dial under Create booking, which writes any calendar entry. This client has no email address, so no link can be sent to them: tell them the time yourself.";
const bookAgreed = "Have the host book it in Dial under Create booking, or from the client's request with Create agreed booking. That writes any calendar entry and emails the client. No private link offers a time of an event that is open for requests only.";
const obligations = {
  calendar: ["calendar_write_required", "Dial must also write this booking to the connected calendar, which this tool never does."],
  webhook: ["webhook_required", "An enabled webhook must also report this booking change, which this tool never does."],
  workflow: ["workflow_required", "An enabled workflow must also run for this booking, which this tool never does."],
} as const;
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
/** Nobody tells this client but the caller. The hosts' own mail still goes, unless the call asked for none. */
const untold = (action: Action, silent: boolean, decideAt?: string) => ({ ...unsent(action, false, undefined, decideAt), hearsNothing,
  next: `${hearsNothing} Tell the client ${action === "book" ? "the time" : action === "move" ? "the new time" : "that the visit is cancelled"} yourself, by telephone or in person, or ask the desk to.${silent ? "" : " The hosts get their own mail about it."}${decideAt ? ` Dial sent no mail to the hosts either, because company policy has no answer for the external class. ${ownerStep(decideAt)}` : ""}` });
/** What the committed queue holds for the invitee. Queued mail is not delivered mail. */
const told = (action: Action, booking: BookingRecord, before: BookingRecord | undefined, mailProblem: string | null, { says, gaps }: ReturnType<typeof mailSays>) => {
  const own = booking.deliveries.filter(delivery => delivery.occurrenceId === booking.occurrence.id && delivery.recipientRole === "invitee");
  const notice = own.find(delivery => delivery.kind === "mail_send" && delivery.noticeKind === noticeKinds[action]);
  if (!notice) return unsent(action, false, before);
  const askedForNone = own.some(delivery => delivery.kind === "reminder" && delivery.lastErrorCode === remindersOff);
  return { sent: notice.state === "succeeded", queued: true, deliveryId: notice.id, ...(askedForNone ? { remindersOff: "This client asked for no reminders, so none is set." } : {}),
    remindersScheduled: own.some(delivery => delivery.kind === "reminder" && delivery.state === "pending"),
    inviteeHasEarlierConfirmation: Boolean(before && holdsManageLink(before)), contactStopped: false, mailProblem,
    next: mailProblem
      ? `Dial queued the ${noticeKinds[action]} email, but its mail connection reports ${mailProblem}. Read this deliveryId in dial.delivery.list with the booking id. If it failed, follow its next step and tell the host that the invitee has not heard.`
      : `Dial emails the invitee ${says}, so do not send your own message about this. ${gaps} The ${noticeKinds[action]} email is queued, not delivered. Before you say that they were told, check this deliveryId in dial.delivery.list with the booking id, or in deliveries of dial.bookings.list to check several bookings in one call.` };
};

export function bookingActions(services: AppServices, mail?: AgentMail): ToolDefinition[] {
  const decideAt = mail?.decideAt;
  // Until the owner has answered, these tools send nothing and so do not carry the class that sending does.
  const classes: ToolDefinition["classes"] = ["live", "sensitive", ...(decideAt ? [] : ["external" as const])];
  const chosenSilent = (args: Telling) => args.notify === false || args.send === false || args.alreadyTookPlace === true;
  const isSilent = (args: Telling) => chosenSilent(args) || decideAt !== undefined;
  const isAgreed = (args: { agreed?: boolean; requestId?: string }) => args.agreed === true || args.requestId !== undefined;
  const published = async (id: string, agreed: boolean) => {
    const event = required(await services.eventTypes.getEventType(id));
    if (event.status !== "published") throw refusal("event_unavailable");
    if (event.requestOnly && !agreed) throw new ToolRefusal("event_unavailable", "This event is open for requests only, so no time of it can be booked that the host has not agreed.", {
      next: "Ask the host. Once they and the client have agreed this time, repeat the call with agreed true, or for a new booking with the requestId it answers from dial.requests.list." });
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
  const currentBooking = async (args: z.output<typeof current>, ctx: ToolContext) => (await existing(args, ctx)).booking;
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
    if (Date.parse(booking.occurrence.startAt) <= ctx.now()) throw bookingStarted();
    if (booking.rescheduleRequest?.state === "open") throw refusal("not_available");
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
  /** The added people a change concerns, each with the address Dial has for them. The first person hears as an operator. */
  const mailboxes = async (people: (PersonRef | undefined)[]) =>
    (await Promise.all([...new Set(people.flatMap(person => person ? [person.id] : []))].map(id => services.hostProfile.people.mailbox(id)))).filter(person => person !== undefined);
  /** Everybody Dial would email now. A stopped address is left out, as it is at the send. */
  const recipients = async (args: Telling, ctx: ToolContext, invited: string[], people: (PersonRef | undefined)[]) => {
    if (decideAt && args.notify === true) throw new ToolRefusal("policy_unset", "Company policy has no answer yet for the external class, so Dial cannot email anyone about this. Nothing was changed.", {
      unanswered: ["external"], setup_url: decideAt,
      next: `${ownerStep(decideAt)} Until then, leave notify out: Dial makes the change without mail and you tell the invitee yourself.`,
    });
    if (isSilent(args)) return [];
    const hosts = (await hostRecipients(ctx)).filter(host => !host.bookingMailMuted).map(host => host.email);
    const own = (await mailboxes(people)).flatMap(({ email, hosts: operator }) => email && !operator ? [email] : []);
    return [...await reachable([...invited, ...own]), ...hosts];
  };
  const reachable = async (addresses: string[]) => {
    const once = [...new Map(addresses.map(address => [address.toLowerCase(), address])).values()];
    const stopped = await Promise.all(once.map(address => services.publicAbuse.contactStopped(address)));
    return once.filter((_, index) => !stopped[index]);
  };
  /** The booking this conversation already made for this client. Naming it again books and sends nothing. */
  const madeBefore = async ({ message, email, name }: Telling & { email?: string; name: string }) => {
    const made = message && await services.bookings.madeFromMessage(message);
    if (made) requireSameClient(made, email, name);
    return made;
  };
  /** Where a new booking's client can be written to: nowhere without an address, unless they gave one since. */
  const inviteeOf = async (email: string | undefined) => {
    const now = email && (noAddress(email) ? (await services.clients.records.profile(email))?.email : email);
    return now && !noAddress(now) ? [now] : [];
  };
  /** The client and guests this call would write to. */
  const toldOfNew = async (args: z.output<typeof create>) => isSilent(args) || await madeBefore(args) ? [] : reachable(await inviteeOf(args.email));
  const toldOfChange = async (args: z.output<typeof current> & Telling, ctx: ToolContext) => isSilent(args) ? [] : reachable(await bookingRecipients(ctx, (await existing(args, ctx)).booking, true));
  const changeRecipients = async (args: z.output<typeof current> & Telling & { toEventTypeId?: string }, ctx: ToolContext) => {
    const { booking } = await existing(args, ctx), to = args.toEventTypeId ? await services.eventTypes.getEventType(args.toEventTypeId) : undefined;
    return recipients(args, ctx, await bookingRecipients(ctx, booking, true), [booking.person, to?.person]);
  };
  /** What each added person hears of this, so an agent never assumes that they know. */
  const personNotices = async (args: Telling, booking: BookingRecord, before?: BookingRecord) => {
    const people = await Promise.all((await mailboxes([booking.person, before?.person])).map(async ({ id, name, email, hosts }) => {
      const mail = booking.deliveries.findLast(delivery => delivery.kind === "mail_send" && delivery.recipientRole === "person" && delivery.occurrenceId === booking.occurrence.id && delivery.email?.to === email);
      const next = isSilent(args) ? `Dial sent no mail about this. Tell ${name} yourself.`
        : !email ? `Dial has no address for ${name}, so it has not told them. Tell them yourself, and record where to email them as noticeEmail with dial.profile.save.`
        : hosts ? `${name}'s address is an operator's, who gets the hosts' mail about this. No second copy is sent.`
        : await services.publicAbuse.contactStopped(email) ? `Dial's email to ${name}'s address is stopped. Tell them another way.`
        : mail ? `Dial emails ${name}, so do not write to them about this. The mail is queued, not delivered: check this deliveryId in dial.delivery.list with the booking id.`
        : `Dial queued no separate mail for ${name}: their address already gets this news as the invitee or a guest.`;
      return { id, name, noticeEmail: email, queued: Boolean(mail), ...(mail ? { deliveryId: mail.id } : {}), next };
    }));
    return people.length ? { people } : {};
  };
  const scheduling = (emailed: string[], counterparty: "known" | "new") => [live("Dial bookings"), ...bookingReadClass(),
    ...(emailed.length ? [external(emailed.length, counterparty)] : [])];
  const notices = async (action: Action, args: Telling, booking: BookingRecord, ctx: ToolContext, before?: BookingRecord) => {
    const stopped = await contactStopped(booking), people = await personNotices(args, booking, before);
    if (!isSilent(args)) mail?.queued();
    if (args.alreadyTookPlace) return { ...unsent(action, stopped), ...people, ...(noAddress(booking.inviteeEmail) ? { hearsNothing } : {}),
      next: "Nobody was emailed and no reminder is set, because the visit had already started. Once it has ended, mark it with dial.bookings.attendance: until then reports count it as unmarked." };
    if (noAddress(booking.inviteeEmail)) return { ...untold(action, isSilent(args), chosenSilent(args) ? undefined : decideAt), ...people };
    if (isSilent(args) || stopped) return { ...unsent(action, stopped, before, chosenSilent(args) ? undefined : decideAt), ...people };
    const [health, names] = await Promise.all([services.delivery.mailHealth(), clientMailNames(ctx.db, { eventTypeId: booking.eventTypeId ?? null, bookingId: booking.id }, noticeKinds[action])]);
    return { ...told(action, booking, before, health.state === "unhealthy" ? health.reason ?? "unhealthy" : null, mailSays(action, names, booking.changePolicy?.rescheduleReason === "times_agreed_with_host")), ...people };
  };
  /** The reason on a request, beside the mail the owner is asked about. */
  const reasonShown = async (action: Action, args: Telling & { reason?: string }, { visit, bookingId }: BookingMailDraft, ctx: ToolContext) =>
    reasonLine(args.reason, isSilent(args) || !args.reason ? undefined : await clientMailNames(ctx.db, { eventTypeId: visit.eventTypeId, bookingId }, noticeKinds[action]));
  /** The other person's event a booking is given to, after the checks a new booking there would meet. */
  const receiving = async (id: string, booking: BookingRecord, agreed: boolean, ctx: ToolContext) => {
    required(await nativeEvent(ctx.db, id));
    const event = await published(id, agreed);
    if (event.person?.id === booking.person?.id) throw new ToolRefusal("same_person", "This event type belongs to the person who already has the booking. Nothing was changed.", {
      next: "To change only the time, leave toEventTypeId out. To change the person, name an event type of the other person from dial.event.list.",
    });
    return event;
  };
  const nameOf = async (of: { person?: PersonRef }) => (await services.hostProfile.getProfile(of))?.name ?? "the first person";
  /** `client` is their address or reference, when it is known. */
  const telltale = async (emailed: string[], reminders: boolean, client?: string) => {
    const none = client === undefined || noAddress(client), off = reminders && !none && (await services.clients.records.profile(client))?.remindersOffAt;
    return [emailed.length ? `Dial emails ${emailed.join(", ")}${reminders && !off && !none ? " and schedules their reminders" : ""}. No calendar write.` : "No mail or calendar write.",
      ...(off ? ["This client asked for no reminders, so none is set."] : []), ...(none ? [hearsNothing] : [])].join(" ");
  };
  const targetOf = (booking: BookingRecord) => bookingTarget(booking, booking.eventTitle);
  const fromMessage = ({ message }: Telling) => message ? [`From message ${message.reference}`] : [];
  const creation = (args: z.output<typeof create>, ctx: ToolContext) => ({ ...args, email: args.email ?? "", attribution: cleanAttribution(args.attribution), operatorId: ctx.person.id });
  const insteadFor = (email: string | undefined, event: EventTypeRecord) => !email || noAddress(email) ? bookInDial : event.requestOnly ? bookAgreed : offerInstead;
  /** The same answers whether a booking is refused before the owner is asked or at its write. */
  const bookingRefused = async (result: Exclude<OperatorBookingCreateResult, { booking: BookingRecord }>, event: EventTypeRecord, { startAt, email, alreadyTookPlace }: z.output<typeof create>, ctx: ToolContext) => {
    if (result.kind === "calendar_unavailable" || result.kind === "slot_taken") await blockedBy(event.id, "created", insteadFor(email, event), ctx);
    if (result.kind === "client_unclear") return clientUnclear(result.sameName);
    if (result.kind === "invalid_answers") return invalidDetails(result.issues, (await services.hostProfile.getProfile(event))?.phoneNumbers);
    if (result.kind === "slot_invalid") return unavailableTime(result.exclusions, Date.parse(startAt) <= ctx.now(), alreadyTookPlace);
    return refusal(result.kind);
  };
  /** The checks a move meets before its time is looked at. */
  const moving = async (args: z.output<typeof move>, ctx: ToolContext, carriedOut = false) => {
    const record = await change(args, ctx, "reschedule"), { booking } = record;
    const event = args.toEventTypeId ? await receiving(args.toEventTypeId, booking, isAgreed(args), ctx) : await published(required(record.eventId), isAgreed(args));
    const delegated = { ...record, agreed: isAgreed(args), ...withinLimit(booking, "reschedule", args, ctx, carriedOut) };
    if (args.inviteeTimezone !== booking.inviteeTimezone || args.durationMinutes !== undefined && args.durationMinutes !== booking.durationMinutes)
      throw new ToolRefusal("visitor_choice_changed", "The proposed move changes the invitee's duration or time zone.", {
        next: "Use the original durationMinutes and inviteeTimezone from dial.bookings.read.",
      });
    return { delegated, event };
  };
  const moveBlocked = async (args: z.output<typeof move>, { booking, eventId }: BookingDelegation & { booking: BookingRecord }, ctx: ToolContext) => {
    for (const id of [args.toEventTypeId ?? null, eventId]) await blockedBy(id, "rescheduled", changeInDial(booking, "reschedule", await contactStopped(booking)), ctx);
  };
  const cancelling = async (args: z.output<typeof cancel>, ctx: ToolContext, carriedOut = false) => {
    const record = await change(args, ctx, "cancel");
    return { ...record, ...withinLimit(record.booking, "cancel", args, ctx, carriedOut) };
  };
  const cancelBlocked = async ({ booking, eventId }: BookingDelegation & { booking: BookingRecord }, ctx: ToolContext) =>
    blockedBy(eventId, "canceled", changeInDial(booking, "cancel", await contactStopped(booking)), ctx);
  return [
    nativeTool({
      name: "dial.bookings.create", title: "Book a time and tell the invitee", scope: "dial:book", readOnly: false,
      description: "Book an agreed slot on a published free event. Dial emails the invitee their confirmation with a private link to move or cancel, emails the hosts and schedules reminders, as when a host books. The link never appears here. Never send your own message about the booking as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone. reply holds the facts: their local time, the service with its description, and the last time to move or cancel. Supply the visitor's choices. When a message or call led to this, name it in message. In attribution, say where the call came from (source or utm_source and so on), or repeat the original booking's when you replace it, or reports count it as untagged. An event open for requests only is booked at a time the host agreed with the client: say so with agreed, or with the requestId it answers. belowNotice books inside the event's minimum notice when the desk means to. alreadyTookPlace writes down a visit that was never booked, such as a walk-in, and emails nobody; there is no other override, and no approval bypass, payment or calendar write. When the booking is for a person who was added, notices.people says whether Dial emails them too or has no address for them. If the calendar must be written, offer the time with dial.booking_links.offer_times instead. Returns the booking and occurrence IDs, and in notices whether the mail was queued. If this waits for the owner's yes, that yes books it and sends the mail at once: ask the owner for nothing more.",
      input: create, outputSchema: objectOutput, classes, clauses: ["BOOK-001", "BOOK-002", "BOOK-012", "AGENT-001"],
      authorize: async (args, ctx) => { required(await nativeEvent(ctx.db, args.eventTypeId)); },
      // A new booking is about its time. Named by the event alone, a second client's request would read as replacing the first's.
      target: args => ({ kind: "event_time", id: `${String(args.eventTypeId)} ${String(args.startAt)}` }),
      classify: async (args, ctx) => scheduling(await recipients(args, ctx, await inviteeOf(args.email), [(await services.eventTypes.getEventType(args.eventTypeId))?.person]), "new"),
      standing: firstAsk("book", toldOfNew),
      revisionType: "string", revision: async args => (await published(args.eventTypeId, isAgreed(args))).updatedAt,
      async summary(args, ctx) {
        const event = await published(args.eventTypeId, isAgreed(args)), [email] = await inviteeOf(args.email), target = { id: event.id, name: event.title, ...(email ? { email } : {}) }, made = await madeBefore(args);
        if (made) return { target, items: [...fromMessage(args), madeWords(made)] };
        await blockedBy(event.id, "created", insteadFor(args.email, event), ctx);
        const planned = await services.bookings.draftCreation(creation(args, ctx), { ...grant(ctx, event.id), agreed: isAgreed(args) });
        if (planned.kind !== "ready") throw await bookingRefused(planned, event, args, ctx);
        const { draft } = planned, { visit } = draft, source = Object.entries(cleanAttribution(args.attribution));
        return { target, ...await outgoing(ctx, draft, await toldOfNew(args)), items: [
          `${args.alreadyTookPlace ? "Write down a visit that already took place, " : "Book "}${visit.inviteeName} with ${visit.hostName}: ${visitTime(visit)}, ${args.durationMinutes ?? event.durationMinutes} minutes`,
          `Place: ${visit.locationLabel}${visit.locationValue ? `, ${visit.locationValue}` : ""}`,
          ...(event.requestOnly ? ["The event is open for requests only. The agent says that you and the client agreed this time"] : []),
          ...(args.requestId ? ["The client's time request is marked handled"] : []),
          ...(args.belowNotice ? [`Inside the event's ${event.minimumNoticeMinutes}-minute notice if need be`] : []),
          ...(planned.beside ? ["Beside another visit at the same time, on purpose"] : []),
          ...draft.answers.map(({ label, value }) => `${label}: ${Array.isArray(value) ? value.join(", ") : value}`),
          ...fromMessage(args), ...(source.length ? [`Counted in reports under ${source.map(([key, value]) => `${key} ${value}`).join(", ")}`] : []),
          await telltale(await recipients(args, ctx, await inviteeOf(args.email), [event.person]), true, email)] };
      },
      async run(args, ctx) {
        const event = await published(args.eventTypeId, isAgreed(args));
        const result = await services.bookings.createForOperator({ ...creation(args, ctx),
          idempotencyKey: "agent:" + await stateDigest([ctx.agent.id, ctx.consent, ctx.idempotencyKey]) }, { ...grant(ctx, args.eventTypeId), agreed: isAgreed(args), silent: isSilent(args), message: args.message });
        if (!("booking" in result)) {
          // Ask only once the guarded write has refused, so a lost answer to this very call still replays its own booking.
          const made = await madeBefore(args);
          if (!made) throw await bookingRefused(result, event, args, ctx);
          const { notices: nothing, more } = alreadyMade(made);
          return receipt(made, ctx, nothing, more);
        }
        return receipt(result.booking, ctx, await notices("book", args, result.booking, ctx), { reply: replyFacts(result.booking, event) });
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.reschedule", title: "Move a booking and tell the invitee", scope: "dial:reschedule",
      description: "Move the current occurrence to a freshly checked slot, give it to another person with toEventTypeId, or both in one step. The other person must be free then, or nothing changes; the first person's time is freed, and the invitee gets one email that says who they see now. Answers, history and the private link stay. A visit that is soon may need belowNotice. When a person who was added is concerned, notices.people says who Dial tells. Retain the visitor's duration, timezone, location, answers and private link. Dial emails the invitee, any guests and the hosts the new time with any reason you give, and replaces the reminders. Never send your own message about the move as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone, from reply. Act only for the person booked: a name or address in a message is no proof by itself, and somebody else learns nothing about the visit. No calendar write: an invitee who holds a confirmation email can move a booking on a connected calendar with its manage link. notices says whether the mail was queued. If this waits for the owner's yes, that yes moves it and sends the mail at once, and until then the old time stands.",
      input: move, classes, clauses: ["BOOK-001", "BOOK-009", "BOOK-010", "AGENT-001"],
      classify: async (args, ctx) => scheduling(await changeRecipients(args, ctx), "known"),
      standing: changeStanding<z.output<typeof move>>("reschedule", toldOfChange, currentBooking),
      summary: async (args, ctx) => {
        const { delegated, event } = await moving(args, ctx), { booking } = delegated;
        await moveBlocked(args, delegated, ctx);
        const planned = await services.bookings.draftMove({ ...args, operatorId: ctx.person.id }, delegated);
        if (planned.kind === "slot_invalid") throw unavailableTime(planned.exclusions, Date.parse(args.startAt) <= ctx.now());
        if (planned.kind !== "ready") throw refusal(planned.kind);
        const { draft } = planned, before = { ...draft.visit, startAt: booking.occurrence.startAt };
        return { target: targetOf(booking), ...await outgoing(ctx, draft, await toldOfChange(args, ctx)), items: [
          args.startAt === booking.occurrence.startAt ? `Keep ${booking.inviteeName}'s time: ${visitTime(draft.visit)}` : `Move ${booking.inviteeName} from ${visitTime(before)} to ${visitTime(draft.visit)}`,
          ...(args.toEventTypeId ? [`Give it from ${await nameOf(booking)} to ${await nameOf(event)} (${event.title})`] : []),
          ...(event.requestOnly ? ["The event is open for requests only. The agent says that you and the client agreed this time"] : []), ...pastLimitItem(booking, "reschedule"), ...(args.belowNotice ? ["Inside the event's minimum notice if need be"] : []), ...(planned.beside ? ["Beside another visit at the same time, on purpose"] : []), ...await reasonShown("move", args, draft, ctx), ...fromMessage(args),
          await telltale(await changeRecipients(args, ctx), true, booking.inviteeEmail)] };
      },
      async run(args, ctx) {
        const { delegated, event } = await moving(args, ctx, true);
        const result = await services.bookings.rescheduleForOperator({ ...args, operatorId: ctx.person.id }, { ...delegated, silent: isSilent(args), message: args.message });
        if (result.kind !== "rescheduled") {
          if (result.kind === "slot_taken" || result.kind === "calendar_unavailable" && args.toEventTypeId) await moveBlocked(args, delegated, ctx);
          if (result.kind === "slot_invalid") throw unavailableTime(result.exclusions, Date.parse(args.startAt) <= ctx.now());
          throw refusal(result.kind);
        }
        return receipt(result.booking, ctx, await notices("move", args, result.booking, ctx, delegated.booking), { reply: replyFacts(result.booking, event) });
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.cancel", title: "Cancel a booking and tell the invitee", scope: "dial:cancel",
      description: "Cancel a current future booking and release its claim. Dial emails the invitee, any guests and the hosts with any reason you give, and drops the reminders. Never send your own message about the cancellation as well: read notices in the answer, and tell the invitee yourself only when its next says so. That happens when you pass notify: false, or while company policy has no answer for the external class. If they also asked something else, answer that alone, from reply. Act only for the person booked: a name or address in a message is no proof by itself, and somebody else learns nothing about the visit. No calendar write, fee or refund: an invitee who holds a confirmation email can cancel a booking on a connected calendar with its manage link. notices says whether the mail was queued. If this waits for the owner's yes, that yes cancels it and sends the mail at once.",
      input: cancel, classes, clauses: ["BOOK-008", "BOOK-010", "AGENT-001"],
      classify: async (args, ctx) => scheduling(await changeRecipients(args, ctx), "known"),
      standing: changeStanding<z.output<typeof cancel>>("cancel", toldOfChange, currentBooking),
      summary: async (args, ctx) => {
        const delegated = await cancelling(args, ctx), { booking } = delegated;
        await cancelBlocked(delegated, ctx);
        const draft = required(await services.bookings.draftCancellation(booking, args.reason));
        return { target: targetOf(booking), ...await outgoing(ctx, draft, await toldOfChange(args, ctx)), items: [
          `Cancel ${booking.inviteeName}'s booking with ${draft.visit.hostName}: ${visitTime(draft.visit)}`, ...pastLimitItem(booking, "cancel"), ...await reasonShown("cancel", args, draft, ctx), ...fromMessage(args),
          await telltale(await changeRecipients(args, ctx), false, booking.inviteeEmail)] };
      },
      async run(args, ctx) {
        const delegated = await cancelling(args, ctx, true);
        const booking = await services.bookings.cancelDelegated(delegated.booking, { ...delegated, silent: isSilent(args), message: args.message }, args.reason);
        if (!booking) {
          await cancelBlocked(delegated, ctx);
          throw refusal("not_available");
        }
        return receipt(booking, ctx, await notices("cancel", args, booking, ctx, delegated.booking), { reply: replyFacts(booking) });
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.rest_reminders", title: "Rest or wake one visit's reminders", scope: "dial:write",
      description: "Hold back the reminders of one visit that is off but has no new time yet, for example when the host is ill and the client is still choosing. The booking stays, its hour stays taken, and nobody is written to now. Confirmations, changes, a cancellation and messages the host writes still go. The hosts get no reminder of it either. Moving the visit ends the rest by itself, so the new time is reminded. If the visit takes place at its old time after all, wake them with rest false. dial.bookings.read shows remindersRestSince while they rest. For a client who never wants reminders use dial.clients.reminders.",
      input: restReminders, classes: ["standard"], clauses: ["NOTIFY-003", "AGENT-001"],
      classify: () => standard(),
      summary: async (args, ctx) => {
        const { booking } = await existing(args, ctx);
        return { target: targetOf(booking), items: args.rest
          ? ["Remind nobody of this visit until it moves or the reminders are woken", booking.occurrence.startAt, "The booking and its hour stay. Nobody is written to now."]
          : ["Remind of this visit again", booking.occurrence.startAt] };
      },
      async run(args, ctx) {
        await existing(args, ctx);
        const { id, occurrence, deliveries, remindersRestSince } = required(await services.bookings.restReminders(args.id, args.occurrenceId, args.rest));
        const remindersScheduled = deliveries.some(delivery => delivery.kind === "reminder" && delivery.occurrenceId === occurrence.id && delivery.state === "pending");
        return { result: { id, occurrenceId: occurrence.id, remindersRestSince: remindersRestSince ?? null, remindersScheduled,
          ...(remindersRestSince || remindersScheduled ? {} : { next: "No reminder of this visit is left to send, so there is none to rest or wake. If the client must hear something, tell them yourself." }) } };
      },
    }),
    nativeTool({
      ...write, name: "dial.bookings.attendance", title: "Mark or correct attendance", scope: "dial:attendance",
      description: "Record evidence after the current occurrence ends. Supply previousMarkedAt as null for an unmarked booking or the current mark time for a correction. No fee, notification or calendar change.",
      input: attendance, classes: ["standard", "sensitive"], clauses: ["BOOK-011", "AGENT-001"],
      classify: () => [{ class: "standard", facts: { measure: 1 } }, ...bookingReadClass()],
      summary: async (args, ctx) => {
        const { booking } = await existing(args, ctx);
        return { target: targetOf(booking), items: [booking.occurrence.id, booking.occurrence.startAt, `Record ${args.status} replacing ${args.previousMarkedAt ?? "unmarked"}`, args.note, "No mail or calendar write."] };
      },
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

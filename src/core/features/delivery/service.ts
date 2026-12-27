import type { MailBrandReader } from "./mail-brand";
import type { AnalyticsDelivery } from "../analytics";
import { inBusinessWords, templatedCalendar } from "./correspondence";
import { reminderMessage } from "./reminders";
import type { CalendarConnectionService } from "../calendar-connection";
import { ProviderFailure } from "../../platform/calendar";
import type { MailSender } from "../../platform/mail";
import { verifyResendWebhook } from "../../platform/mail";
import { z } from "zod";
import { toMailMessage } from "./email-content";
import { DeliveryRepository, type DeliveryOutboxRecord } from "./repository";
import type { AdmitCallback } from "../../platform/public-admission";
import { discardRequestBody, providerCallbackMaxBytes, readLimitedBody } from "../../shared/http";
import type { OperatorNotificationCommand } from "../../platform/operator-notification-boundary";
import { isOperatorNotification } from "./operator-mail";
import { bookingCancellationMail, type BookingCancellationTemplate } from "./booking-mails";
import { cancellationMoney } from "../bookings";
import type { BookingMoney } from "../payments";
import { spanishConfirmation } from "../locales";
import type { CreditKind } from "../../shared/credit-words";
import { escapeHtml, inviteeCalendarUrl, renderBrandedMail, validateMailUrl, whereToWrite, type BrandedMailInput } from "./branded-layout";
import { hashToken } from "../../platform/auth/tokens";
import { isMessageRefusal } from "../../shared/mail-refusals";
import { addressOf, noAddress } from "../../shared/no-address";
import { RELAY_STOPS, type LetterStops } from "../public-abuse";
import { isLetter } from "./letters";

const retryDelaysMs = [60_000, 3 * 60_000, 8 * 60_000, 18 * 60_000, 30 * 60_000];

export const deliveryJobSchema = z.object({ outboxId: z.string().min(1).max(256), channel:z.enum(["notice","analytics"]).optional() });
export type DeliveryJob = z.infer<typeof deliveryJobSchema>;
/** Queue implementations acknowledge with provider metadata which delivery does not need. */
export type DeliveryJobDispatcher = { send(job: DeliveryJob): Promise<unknown> };

export class ProviderDeliveryService {
  constructor(
    private readonly repository: DeliveryRepository,
    private readonly calendar: CalendarConnectionService,
    private readonly mail: MailSender,
    private readonly resendWebhookSecret: string | undefined,
    private readonly sessionSecret: string,
    private readonly runtime: import("../../shared/runtime-env").RuntimeEnvironment,
    private readonly notices: import("../workspace-notices").NoticeDelivery,
    private readonly operatorNotification?: OperatorNotificationCommand,
    private readonly analytics?: AnalyticsDelivery,
    private readonly mailBrand?: MailBrandReader,
    private readonly letterStops?: LetterStops,
    private readonly bookingMoney?: (bookingId: string) => Promise<BookingMoney | undefined>,
    private readonly bookingCredit?: (bookingId: string) => Promise<{ kind: CreditKind; returned: boolean } | undefined>,
  ) {}

  async processDue(limit = 25, now = new Date()) {
    const ids = await this.repository.dueIds(now.toISOString(), limit);
    const results = await Promise.all(ids.map((id) => this.process({ outboxId: id }, now)));
    return { attempted: results.filter((result) => result !== "not_due").length, succeeded: results.filter((result) => result === "succeeded").length };
  }

  async enqueueDue(dispatcher: DeliveryJobDispatcher, limit = 25, now = new Date()) {
    const page = await this.repository.dueIds(now.toISOString(), limit);
    // A one-minute poll offset gets only one Cron pass before closure. Its
    // complete due batch must fit independently of the ordinary outbox page.
    const reminders = await this.repository.duePollReminderIds(now.toISOString());
    const ids = [...new Set([...page, ...reminders])];
    await Promise.all(ids.map((outboxId) => dispatcher.send({ outboxId })));
    const noticeIds=await this.notices.dueIds(now.toISOString(),limit);
    await Promise.all(noticeIds.map(outboxId=>dispatcher.send({outboxId,channel:"notice"})));
    const analyticsIds = this.analytics ? await this.analytics.dueIds(now.toISOString(),limit) : [];
    await Promise.all(analyticsIds.map(outboxId=>dispatcher.send({outboxId,channel:"analytics"})));
    return { enqueued: ids.length+noticeIds.length+analyticsIds.length };
  }

  async processUnknown(job: unknown, now = new Date()) {
    const parsed = deliveryJobSchema.safeParse(job);
    if (!parsed.success) throw new ProviderFailure("invalid_delivery_payload", false);
    return this.process(parsed.data, now);
  }

  async process(job: DeliveryJob, now = new Date()): Promise<"succeeded" | "retrying" | "failed" | "not_due"> {
    if(job.channel==="notice")return this.notices.process(job.outboxId,now);
    if(job.channel==="analytics") { if(!this.analytics)throw new Error("Analytics delivery is not configured"); return this.analytics.process(job.outboxId,now); }
    const record = await this.repository.claim(job.outboxId, now.toISOString());
    if (!record) return "not_due";
    let providerMessageId: string | null | undefined;
    try {
      providerMessageId = await this.execute(record, now);
      await this.repository.succeeded(record, providerMessageId);
    } catch (error) {
      const failure = asProviderFailure(error);
      const backoff = retryDelaysMs[record.attempts - 1];
      const remainingMs = Date.parse(record.firstAttemptAt) + 60 * 60_000 - now.getTime();
      // Provider throttling cannot extend NOTIFY-005's retry window. At the
      // deadline, remaining retries are due immediately; late work is final.
      const delay = backoff === undefined ? undefined : Math.min(Math.max(backoff, (failure.retryAfterSeconds ?? 0) * 1000), remainingMs);
      const retryable = failure.retryable && delay !== undefined && remainingMs >= 0;
      if (this.repository.mailProvider !== "rer" && failure.code === "unauthorized" && ["mail_send", "reminder"].includes(record.kind)) await this.repository.setMailHealth("unhealthy", failure.code);
      await this.recordRelayOutcome(record, failure);
      if (failure.code === "forbidden" && RELAY_STOPS.includes(failure.refusal ?? "")) await this.letterStops?.refusedByRelay(String(parsePayload(record.payloadJson).to));
      await this.repository.failed(record, {
        retryable,
        errorCode: failure.refusal ?? failure.code,
        nextAttemptAt: retryable ? new Date(now.getTime() + delay).toISOString() : undefined,
      }, now.toISOString());
      return retryable ? "retrying" : "failed";
    }
    if (providerMessageId !== undefined) await this.recordRelayOutcome(record);
    return "succeeded";
  }

  /**
   * The one-minute scheduled pass. A calendar failure it sees is only handed to the confirmation check
   * (NOTIFY-007), which alerts if the failure persists; recoveries and mail transitions are recorded here.
   */
  async reconcileConnections() {
    return this.reconcile({ confirming: false });
  }

  /** NOTIFY-007's confirmation check: a calendar that still fails is alerted once for the incident. */
  async confirmConnections() {
    return this.reconcile({ confirming: true });
  }

  private async reconcile({ confirming }: { confirming: boolean }) {
    // A connection that read healthy at the check before this one ended its incident, so a failure a confirmation sees
    // now is a new sighting with its own confirmation already scheduled, never the alert for the incident that cleared.
    const before = (await this.calendar.connectionHealth()).state;
    const [calendar, mail] = await Promise.all([this.calendar.checkConnection(), this.checkMailConnectionInternal()]);
    const calendarHealth = await this.calendar.connectionHealth();
    if (calendarHealth.state !== "disconnected") {
      const status = calendarHealth.state === "healthy" ? "healthy" : "unhealthy";
      const unconfirmed = status === "unhealthy" && (confirming ? before === "healthy" : await this.repository.connectionStatus("google_calendar") !== "unhealthy");
      if (unconfirmed) {
        if (!confirming) await this.calendar.requestConfirmation();
      } else {
        const transition = await this.repository.setConnectionHealth("google_calendar", status, calendarHealth.reason);
        if (transition.changed) await this.repository.enqueueConnectionAlert({ provider: "google_calendar", status, reason: calendarHealth.reason, alertCycle: transition.alertCycle });
      }
    }
    if (mail.transition.changed) await this.repository.enqueueConnectionAlert({
      provider: this.repository.mailProvider,
      status: mail.kind === "healthy" ? "healthy" : "unhealthy",
      reason: mail.kind === "unavailable" ? mail.code : null,
      alertCycle: mail.transition.alertCycle,
    });
    return { calendar, mail };
  }

  async renewCalendarChannels() {
    return this.calendar.renewExpiringPushChannels();
  }

  async receiveResendWebhook(request: Request, admit: AdmitCallback) {
    if (!this.resendWebhookSecret || !["svix-id", "svix-timestamp", "svix-signature"].every(name => request.headers.has(name))) { await discardRequestBody(request); return { kind: "unauthorized" as const }; }
    const body = await readLimitedBody(request, providerCallbackMaxBytes);
    if (!body) return { kind: "too_large" as const };
    const verified = await verifyResendWebhook(body, request.headers, this.resendWebhookSecret);
    if (!verified) return { kind: "unauthorized" as const };
    const admission = await admit();
    if (admission.kind === "limited") return { kind: "rate_limited" as const, retryAfterSeconds: admission.retryAfterSeconds };
    const event = parseResendEvent(new TextDecoder().decode(body));
    if (!event) return { kind: "ignored" as const };
    const providerEventId = request.headers.get("svix-id")!;
    const recorded = await this.repository.recordWebhook({ providerEventId, occurredAt: event.createdAt, providerMessageId: event.providerMessageId });
    if (!recorded) return { kind: "duplicate" as const };
    if (event.type === "email.bounced" || event.type === "email.failed" || event.type === "email.complained") {
      if (event.providerMessageId) await this.repository.markProviderMessageFailed(event.providerMessageId, event.type === "email.bounced" ? "bounced" : "permanent_delivery_failure");
      await this.repository.completeWebhook(providerEventId, "processed");
      return { kind: "accepted" as const };
    }
    // Inbound mail is intentionally discarded: Dial has no inbound mail workflow.
    await this.repository.completeWebhook(providerEventId, event.type === "email.received" ? "ignored" : "processed");
    return { kind: "accepted" as const };
  }

  async mailHealth() {
    return this.repository.mailHealth();
  }

  /** Runs the provider's sender-domain check and persists the resulting health. */
  async checkMailConnection() {
    return this.checkMailConnectionInternal();
  }

  private async execute(record: DeliveryOutboxRecord, now: Date) {
    let payload = parsePayload(record.payloadJson);
    if (record.kind === "calendar_upsert") {
      if (await this.repository.calendarCommandState(record) !== "current") return undefined;
      if (record.bookingId) payload = { ...payload, lockedTimezone: await this.repository.calendarPresentationZone(record.bookingId) };
      let event: import("../../platform/calendar/types").ManagedCalendarEvent = templatedCalendar(calendarEventFrom(payload, record), record.bookingId && record.occurrenceId ? await this.repository.correspondence(record.bookingId, record.occurrenceId, this.runtime) : undefined);
      if (record.bookingId) {
        const released = await this.repository.releasedRescheduleRequest(record.bookingId);
        if (released) event = {...event,title:`Reschedule requested: ${event.title}`,transparency:"transparent"};
      }
      event = { ...event, guestEmails: record.bookingId ? await this.repository.guestEmails(record.bookingId) : [] };
      if (record.bookingId && await this.repository.guestsEnabled(record.bookingId)) event = { ...event, description: "Dial booking invitation. The invitee manages this booking." };
      const result = await this.calendar.upsertManagedEvent(event, beginCleanup => this.repository.calendarDuplicateRecoveryAdmitted(record, beginCleanup));
      const delivered = await this.repository.markCalendarDelivered(record, result);
      if (delivered.meetingFailed) throw new ProviderFailure("meeting_creation_failed", false);
      return result.providerEventId;
    }
    if (record.kind === "calendar_cancel") {
      if (!record.bookingId) throw new ProviderFailure("invalid_delivery_payload", false);
      if (await this.repository.calendarCommandState(record) !== "current") return undefined;
      await this.calendar.cancelManagedEvent(record.bookingId);
      await this.repository.markCalendarCancelled(record);
      return undefined;
    }
    if (record.kind === "reminder") {
      const booking = await this.repository.reminderBooking(record, now.toISOString());
      if (!booking) throw new ProviderFailure("superseded_occurrence", false);
      const reminder = reminderMessage(booking, payload);
      if (!reminder) throw new ProviderFailure("invalid_delivery_payload", false);
      payload = { ...payload, ...reminder };
    }
    if (payload.messageKind === "approvals_waiting" && !isRecord(payload.wireMail)) {
      // Somebody may have answered in the meantime. What is settled is not asked for again.
      const waiting = await this.repository.approvalMail(payload, now.toISOString());
      if (!waiting) return undefined;
      payload = { ...payload, ...waiting };
    }
    if (typeof payload.rescheduleRequestId === "string" && !await this.repository.activeRescheduleRequest(payload.rescheduleRequestId,now.toISOString())) throw new ProviderFailure("superseded_occurrence",false);
    // Direct messages, receipts and invoices (PAY-005) belong to the booking, not to one of its times.
    if (record.kind === "mail_send" && !await this.repository.currentBookingMail(record, payload.bookingState === "cancelled", ["host_contact", "receipt", "invoice"].includes(String(payload.messageKind)))) throw new ProviderFailure("superseded_occurrence", false);
    const providerKey = string(payload.providerIdempotencyKey) ?? record.idempotencyKey;
    // Freeze the exact provider bytes before the effect. An ambiguous explicit
    // retry retains both those bytes and the original provider identity.
    const frozen = isRecord(payload.wireMail) ? payload.wireMail : undefined;
    const confirmation = record.kind === "mail_send" && (isRecord(payload.confirmationLayout) || payload.messageKind === "confirmation");
    const brand = !frozen && confirmation ? await this.mailBrand?.read() : undefined;
    if (!frozen && confirmation && isRecord(payload.confirmationLayout)) {
      payload.html = renderBrandedMail({ ...payload.confirmationLayout as BrandedMailInput, brand });
    }
    if (!frozen && payload.mailTemplate !== undefined) {
      const template = bookingCancellationTemplate(payload.mailTemplate);
      if (!template || (payload.recipientRole !== "invitee" && payload.recipientRole !== "operator")) throw new ProviderFailure("invalid_delivery_payload", false);
      const snapshot = await this.repository.cancellationMailSnapshot(record);
      if (!snapshot || !record.bookingId) throw new ProviderFailure("invalid_delivery_payload", false);
      const [money, credit] = await Promise.all([this.bookingMoney?.(record.bookingId), this.bookingCredit?.(record.bookingId)]);
      payload = {
        ...payload,
        ...bookingCancellationMail({
          ...snapshot,
          payment: template.payment ?? (money && cancellationMoney(money, template.outcome)),
          credit,
          hostName: template.hostName,
          calendarState: snapshot.calendarState,
          actor: template.actor,
          reason: template.reason,
          reasonUntold: template.reasonUntold,
          recipientRole: payload.recipientRole,
        }),
      };
    }
    if (!frozen && payload.recipientRole === "invitee" && typeof payload.manageUrl === "string") {
      const manageUrl = await this.currentInviteeManageUrl(record, now);
      payload.manageUrl = manageUrl;
      refreshInviteeManageLinks(payload, manageUrl);
    }
    if (!frozen && payload.recipientRole === "invitee" && record.bookingId && record.occurrenceId) {
      const kind = record.kind === "reminder" ? "reminder" : payload.messageKind;
      if (kind === "confirmation" || kind === "reschedule" || kind === "cancellation" || kind === "reminder" || kind === "rescheduleRequest" || kind === "rescheduleRequestReminder") {
        const data = await this.repository.correspondence(record.bookingId, record.occurrenceId);
        if (kind === "confirmation" && data?.config.inviteeConfirmationEnabled === false) {
          // Queue order is not authority. Under the booking coordinator, attempt
          // the pending calendar write first; any failure still sends Dial mail.
          const calendar = await this.repository.confirmations.calendar(record);
          if (calendar?.state === "pending" && calendar.outboxId) await this.process({ outboxId: calendar.outboxId }, now);
          if ((await this.repository.confirmations.calendar(record))?.state === "succeeded") {
            await this.repository.confirmations.suppress(record);
            return undefined;
          }
        }
        if (data) payload = inBusinessWords(payload, kind, data, await this.currentInviteeManageUrl(record, now), brand);
      }
    }
    if (!frozen && payload.recipientRole === "invitee" && typeof payload.manageUrl === "string" && typeof payload.text === "string" && payload.text.includes(payload.manageUrl))
      payload = { ...payload, text: `${payload.text}\n\n${payload.text.includes(spanishConfirmation.manageText) ? spanishConfirmation.write : whereToWrite}` };
    const message = toMailMessage(frozen ?? { ...payload, kind: answerKind(record, payload) }, providerKey);
    // The store takes no mail for a client without an address. This is the last look before anything is sent.
    if (!message || noAddress(message.to)) throw new ProviderFailure("invalid_delivery_payload", false);
    if (payload.messageKind === "workflow" && (typeof payload.workflowId !== "string" || typeof payload.workflowVersion !== "number"
      || typeof payload.workflowCreatorId !== "string"
      || !await this.repository.workflowMailAuthorized(payload.workflowId,payload.workflowVersion,payload.workflowCreatorId,record))) {
      throw new ProviderFailure("workflow_authority_revoked", false);
    }
    if (await this.repository.operatorMailRevoked(record)) throw new ProviderFailure("operator_removed", false);
    // PUBLIC-006: every letter passes here just before it goes, whoever set it off and however long it waited.
    const stopped = isLetter(record, payload) ? await this.letterStops?.refusal(message.to) : null;
    if (stopped) throw new ProviderFailure("letter_stopped", false, undefined, false, stopped);
    // PUBLIC-006: checked at the send, so mail queued before the person asked to stop is refused too.
    // What they do themselves after that is still answered.
    const actedAt = inviteeActedAt(payload);
    if (await this.repository.contactStopped(message.to, actedAt)) throw new ProviderFailure("recipient_stopped", false);
    if (isOperatorBookingMail(record, payload) && await this.repository.bookingMailMuted(message.to)) return undefined;
    if (!frozen) await this.repository.freezeMail(record, message, payload.recipientRole === "invitee" && typeof payload.manageUrl === "string" ? payload.manageUrl : undefined);
    if (isOperatorNotification(record, payload)) {
      if (!this.operatorNotification) throw new ProviderFailure("operator_notification_coordination_missing", false);
      return this.operatorNotification<string | null>("send", { outboxId: record.id, attempt: record.attempts });
    }
    if (!await this.repository.pollReminderAuthorized(record,now.toISOString(),this.sessionSecret)) throw new ProviderFailure("poll_reminder_inactive",false);
    return (await this.mail.send(message)).providerMessageId;
  }

  private async currentInviteeManageUrl(record: DeliveryOutboxRecord, now: Date) {
    const capability = await this.repository.currentInviteeManageCapability(record, now.toISOString());
    if (!capability) throw new ProviderFailure("invalid_delivery_payload", false);
    for (const candidate of capability.manageUrls) {
      try {
        const manageUrl = validateMailUrl(candidate);
        const parsed = new URL(manageUrl);
        const match = /^\/manage\/([^/]+)\/?$/u.exec(parsed.pathname);
        if (!match || parsed.search || parsed.hash) continue;
        if (await hashToken(match[1], this.sessionSecret) === capability.tokenHash) return manageUrl;
      } catch {
        // An invalid stored candidate cannot authorize a message; other current rows may still hold the active URL.
      }
    }
    throw new ProviderFailure("invalid_delivery_payload", false);
  }

  /** The relay has no read-only probe, so its health is what real sends last met: accepted, 401, 402/403 or 5xx. */
  private async recordRelayOutcome(record: DeliveryOutboxRecord, failure?: ProviderFailure) {
    if (this.repository.mailProvider !== "rer" || !["mail_send", "reminder"].includes(record.kind)) return;
    let reason: string | null;
    if (!failure) reason = null;
    else if (isMessageRefusal(failure.refusal)) return;
    else if (failure.code === "unauthorized" || failure.code === "forbidden") reason = failure.code;
    else if (failure.relayOutage) reason = "provider_unavailable";
    else return;
    const status = reason === null ? "healthy" : "unhealthy";
    const transition = await this.repository.setMailHealth(status, reason);
    if (transition.changed) await this.repository.enqueueConnectionAlert({ provider: this.repository.mailProvider, status, reason, alertCycle: transition.alertCycle });
  }

  private async checkMailConnectionInternal() {
    try {
      const result = await this.mail.checkConnection();
      const transition = await this.repository.setMailHealth("healthy", null);
      return { kind: "healthy" as const, checkedAt: result.checkedAt, transition };
    } catch (error) {
      const failure = asProviderFailure(error);
      const transition = await this.repository.setMailHealth("unhealthy", failure.code);
      return { kind: "unavailable" as const, code: failure.code, transition };
    }
  }
}

const inviteeActedAt = (payload: Record<string, unknown>) => payload.recipientRole === "invitee" && payload.guest !== true ? string(payload.inviteeActedAt) : undefined;
/** The relay's labels. A link or code the invitee asked for is `auth`. A confirmation of what they booked, changed or paid
 * is `transactional`. A reminder, an offer and anything that the host or an agent set off carry none. */
function answerKind(record: DeliveryOutboxRecord, payload: Record<string, unknown>) {
  if (record.kind !== "mail_send" || !inviteeActedAt(payload)) return undefined;
  return payload.messageKind === "invitation_manage" || payload.messageKind === "credit_code" ? "auth" : "transactional";
}

function calendarEventFrom(payload: Record<string, unknown>, record: DeliveryOutboxRecord) {
  const invitee = isRecord(payload.invitee) ? payload.invitee : undefined;
  const eventTitle = string(payload.eventTitle);
  const startAt = string(payload.startAt);
  const endAt = string(payload.endAt);
  const timeZone = string(payload.lockedTimezone) ?? string(payload.hostTimezone);
  const inviteeName = string(invitee?.name);
  const inviteeEmail = string(invitee?.email);
  const location = string(payload.location);
  const icalUid = string(payload.icalUid);
  const requestGoogleMeet = payload.locationType === "google_meet";
  if (!eventTitle || !startAt || !endAt || !timeZone || !inviteeName || !inviteeEmail || (!location && !requestGoogleMeet) || !record.occurrenceId || !record.bookingId || !icalUid) {
    throw new ProviderFailure("invalid_delivery_payload", false);
  }
  return {
    idempotencyKey: record.idempotencyKey,
    bookingId: record.bookingId,
    occurrenceId: record.occurrenceId,
    icalUid,
    title: eventTitle,
    description: `Dial booking with ${inviteeName}`,
    location: location ?? "Google Meet",
    startAt,
    endAt,
    timeZone,
    inviteeEmail: addressOf(inviteeEmail) ?? undefined,
    requestGoogleMeet,
  };
}

function parsePayload(value: string) {
  try {
    const payload: unknown = JSON.parse(value);
    if (!isRecord(payload)) throw new Error("Expected an object");
    return payload;
  } catch {
    throw new ProviderFailure("invalid_delivery_payload", false);
  }
}

function parseResendEvent(payload: string): { type: string; providerMessageId?: string; createdAt?: string } | undefined {
  try {
    const value: unknown = JSON.parse(payload);
    if (!isRecord(value) || typeof value.type !== "string") return undefined;
    const data = isRecord(value.data) ? value.data : undefined;
    return {
      type: value.type,
      providerMessageId: typeof data?.email_id === "string" ? data.email_id : undefined,
      createdAt: typeof value.created_at === "string" ? value.created_at : undefined,
    };
  } catch {
    return undefined;
  }
}


function asProviderFailure(error: unknown) {
  return error instanceof ProviderFailure ? error : new ProviderFailure("internal_error", false);
}

function bookingCancellationTemplate(value: unknown): BookingCancellationTemplate | undefined {
  if (!isRecord(value) || value.kind !== "booking-cancellation" || typeof value.hostName !== "string" || typeof value.actor !== "string") return undefined;
  if (value.reason !== undefined && typeof value.reason !== "string") return undefined;
  const payment = isRecord(value.payment) && typeof value.payment.amount === "string" && typeof value.payment.reference === "string" && ["payment", "deposit", "setup"].includes(String(value.payment.kind)) && Array.isArray(value.payment.notes) && value.payment.notes.every(note => typeof note === "string")
    ? { amount: value.payment.amount, reference: value.payment.reference, kind: value.payment.kind as "payment" | "deposit" | "setup", notes: value.payment.notes as string[] } : undefined;
  if (value.payment !== undefined && !payment) return undefined;
  return { kind: "booking-cancellation", hostName: value.hostName, actor: value.actor, ...(typeof value.reason === "string" ? { reason: value.reason } : {}), ...(value.reasonUntold === true ? { reasonUntold: true } : {}), ...(isRecord(value.outcome) ? { outcome: value.outcome as BookingCancellationTemplate["outcome"] } : {}), ...(payment ? { payment } : {}) };
}

function refreshInviteeManageLinks(payload: Record<string, unknown>, manageUrl: string) {
  let calendarUrl: string;
  try {
    validateMailUrl(manageUrl);
    calendarUrl = inviteeCalendarUrl(manageUrl);
  } catch {
    throw new ProviderFailure("invalid_delivery_payload", false);
  }
  if (typeof payload.text === "string") {
    const text = replaceLastActionLine(payload.text, "Manage this booking", manageUrl);
    payload.text = replaceLastActionLine(text, "Add to calendar", calendarUrl);
  }
  if (typeof payload.html === "string") {
    const html = refreshActionHref(payload.html, "Manage booking", manageUrl);
    payload.html = refreshActionHref(html, "Add to calendar", calendarUrl);
  }
}

function replaceLastActionLine(text: string, label: string, href: string) {
  const lines = text.split("\n");
  const prefix = `${label}: `;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].startsWith(prefix)) {
      lines[index] = `${prefix}${href}`;
      break;
    }
  }
  return lines.join("\n");
}

function refreshActionHref(html: string, label: string, href: string) {
  const safeHref = escapeHtml(validateMailUrl(href));
  return html.replace(/<a\b([^>]*)>([^<]*)<\/a>/gu, (anchor, attributes: string, content: string) => {
    if (content !== label || !/\bhref="[^"]*"/u.test(attributes)) return anchor;
    return `<a${attributes.replace(/\bhref="[^"]*"/u, `href="${safeHref}"`)}>${content}</a>`;
  });
}

function isOperatorBookingMail(record: DeliveryOutboxRecord, payload: Record<string, unknown>) {
  return payload.messageKind !== "host_contact" && record.bookingId !== null && (record.kind === "mail_send" || record.kind === "reminder") && payload.recipientRole === "operator";
}

function string(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

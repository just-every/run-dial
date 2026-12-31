import type { ClickIds } from "../analytics";
import type { BookingAttribution } from "./link-context";
import type { BookingMessage } from "./messages";
import type { EventQuestionInput, EventTypeRecord } from "../event-types";
import type { MailAttachment } from "../../platform/mail";
import type { BookingCancellationTemplate, NoticeMetadata } from "../delivery";
import type { FieldIssue } from "../../shared/field-issues";
import { isInviteeEmail } from "../../shared/invitee-email";
import { isNoAddressReference } from "../../shared/no-address";
import { normalizePhoneNumber, phoneInstruction, type PhoneReading } from "../../shared/phone";

export type InviteeAnswers = Record<string, string | string[]>;
/** `phone` is a telephone number the desk wrote down that no question or location of the event holds. */
export type ValidatedInvitee = { name: string; email: string; answers: InviteeAnswers; guests?: string[]; phone?: string };
export type BookingState = "confirmed" | "cancelled" | "rescheduled";
export type DeliveryState = "pending" | "succeeded" | "failed";
export type BookingOccurrence = {
  id: string;
  sequence: number;
  startAt: string;
  endAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  hostDate: string;
  state: "current" | "rescheduled" | "cancelled";
  isCurrent: boolean;
};
export type BookingHistoryEntry = {
  id: string;
  occurrenceId: string | null;
  action: "manage_link_rotated" | "created" | "rescheduled" | "cancelled" | "attendance_marked" | "calendar_cancelled" | "reschedule_requested" | "reschedule_request_reminded" | "reschedule_request_picked" | "reschedule_request_expired"
    | "payment_received" | "payment_balance" | "payment_refund" | "payment_late_cancel_fee" | "payment_no_show_fee" | "payment_invoice";
  actorType: "invitee" | "operator" | "calendar_provider" | "system";
  actorId: string | null;
  previousStartAt: string | null;
  newStartAt: string | null;
  reason: string | null;
  createdAt: string;
  /** The message this booking or change came from, when whoever made it named one. */
  message?: BookingMessage;
};
export type BookingDelivery = Partial<NoticeMetadata> & {
  confirmationSuppressed?: boolean;
  suppressionReason?: string | null;
  id: string;
  kind: "calendar_upsert" | "calendar_cancel" | "mail_send" | "reminder";
  occurrenceId: string | null;
  state: "pending" | "processing" | "succeeded" | "failed" | "suppressed";
  attempts: number;
  lastErrorCode: string | null;
  createdAt: string;
  succeededAt: string | null;
  email?: { to: string; subject: string; text: string };
};
export type BookingAttendance = { status: "attended" | "no_show"; note: string; operatorId: string; markedAt: string };
export type BookingCalendarConflict = {
  id: string;
  occurrenceId: string;
  providerEventId: string;
  providerUpdatedAt: string;
  canonicalStartAt: string;
  canonicalEndAt: string;
  canonicalLocation: string;
  externalStartAt: string | null;
  externalEndAt: string | null;
  externalLocation: string | null;
  state: "open" | "restored" | "cancelled";
  createdAt: string;
};
export type BookingRecord = {
  /** Whose booking it is, when that is not the first person. */
  person?: import("../../shared/people-sql").PersonRef;
  rescheduleRequest?: import("./reschedule-requests").RescheduleRequest;
  changePolicy?: import("../../shared/change-policy").ChangePolicyDecision;
  lockedTimezone?: string;
  browserTimezone?: string | null;
  imported?: number;
  attribution: BookingAttribution;
  postBookingRedirectUrl: string | null;
  id: string;
  eventTypeId: string | null;
  eventSlug: string;
  eventTitle: string;
  durationMinutes: number;
  locationType: string;
  locationLabel: string;
  locationValue: string;
  inviteeName: string;
  inviteeEmail: string;
  hostTimezone: string;
  inviteeTimezone: string;
  state: BookingState;
  icalUid: string;
  calendarState: DeliveryState | "not_required";
  meetingState: DeliveryState | "not_required";
  meetingUrl: string | null;
  calendarProviderEventId: string | null;
  calendarProviderUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  cancelledReason: string | null;
  occurrence: BookingOccurrence;
  /** The other visits the same person has during this one. Only the desk can put two side by side, and only on purpose. */
  beside?: Array<{ id: string; inviteeName: string; startAt: string; endAt: string }>;
  answers: Array<{ key: string; label: string; kind: string; value: string | string[] }>;
  history: BookingHistoryEntry[];
  deliveries: BookingDelivery[];
  /** Since when nobody is reminded of the present time, because the visit is off and has no new time yet. */
  remindersRestSince?: string;
  attendance: BookingAttendance | null;
  calendarConflicts: BookingCalendarConflict[];
  /** PAY-008: money written down as paid at the desk, taken-back records included. Never part of `payment` or `money`. */
  deskMoney?: import("../../shared/desk-money").DeskMoney[];
  /** PAY-001: present when the booking was paid through Stripe; cancel and reschedule keep it. */
  payment?: import("../payments").BookingPayment;
  /** PAY-003: the terms shown, the saved-card consent and every later money movement (operator record only). */
  money?: import("../payments").BookingMoney;
};

/** PAY-003: a booking's money as the invitee's receipt and manage page show it. */
export type PaymentSummary = {
  /** The first payment (PAY-001): the full price or a deposit; zero when only a card was saved. */
  amountCents: number;
  currency: import("../../shared/currency").Currency;
  reference: string;
  kind: "payment" | "deposit" | "setup" | "invoice";
  priceCents: number;
  paidCents: number;
  refundedCents: number;
  feesCents: number;
  netCents: number;
  balanceDueCents: number;
  balanceDueAt: string | null;
  balanceUrl?: string;
  freeWindowEndsAt: string | null;
  policy: string[];
  cardSaved: boolean;
  /** PAY-005: sales tax net of refunds, the business receipts name, each payment with its tax, and an issued invoice. */
  taxCents: number;
  taxSummary: string | null;
  businessName: string;
  payments: Array<{ kind: string; amountCents: number; taxCents: number; reference: string; paidAt: string }>;
  invoice?: { url: string; number: string | null; amountCents: number; taxCents: number; paid: boolean };
  movements: Array<{ kind: string; amountCents: number; status: string; createdAt: string; reference: string | null }>;
  /** What cancelling now would do, while the booking is still open. */
  cancellation?: { outcome: "refund" | "late_fee" | "none"; amountCents: number };
};

export type BookingSelection = { startAt: string; endAt: string; inviteeTimezone: string };
export type BookingNonce = { nonce: string; expiresAt: string; selection: BookingSelection };
export type BookingActor = { type: "invitee" } | { type: "operator"; operatorId: string } | { type: "calendar_provider" };
export type BookingConfirmation = {
  entitlement?: Awaited<ReturnType<import("../payments/entitlements").Entitlements["forBooking"]>>;
  guests?: string[]; guestLimit?: number;
  hostMessage?: { at: string; state: "sent" | "waiting" | "failed" };
  rescheduleRequest?: import("./reschedule-requests").RescheduleRequest;
  lockedTimezone?: string;
  browserTimezone?: string | null;
  changePolicy?: import("../../shared/change-policy").ChangePolicyDecision;
  postBookingRedirectUrl?: string;
  bookingReference?: string;
  event: Pick<BookingRecord, "eventTitle" | "durationMinutes">;
  host: { name: string; timezone: string; avatarKey?: string | null };
  occurrence: Pick<BookingOccurrence, "startAt" | "endAt">;
  inviteeTimezone: string;
  location: { label: string; value?: string; state: "ready" | "pending" };
  calendarState: DeliveryState | "not_required";
  meetingState: DeliveryState | "not_required";
  manageUrl: string;
  icsUrl: string;
  approval?: { state: "pending"|"approved"|"declined"|"expired"; expiresAt: string; paymentState?: "setup_pending"|"authorized"|"capture_pending"|"void_pending"|"captured"|"voided"|"refund_pending"|"refunded"; amountCents?:number;currency?:import("../../shared/currency").Currency;capturedCents?:number;refundedCents?:number;saveCard?:boolean;mode?:"payment"|"setup" };
  state: BookingState | "pending_approval" | "declined" | "expired";
  payment?: PaymentSummary;
};

export type BookingEmail = {
  confirmationLanguage?: "en" | "es";
  guest?: true;
  guestNoticeKind?: "confirmation" | "reschedule" | "cancellation";
  changeReason?: string;
  messageKind?: "confirmation" | "reschedule" | "cancellation";
  operatorAccess?: { id: string; generation: number };
  /** The hosts' mail to an added person about a booking of their own (role "operator"). */
  personAccess?: { id: string };
  /** The booking went to somebody else: this person is told once and never reminded. */
  handedOver?: true;
  /** The sentence that says who the booking is with now. A template speaks only of time, so the mail opens with this. */
  personChanged?: string;
  manageUrl?: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** The payment lines in it, for a mail that goes out in a business's own words. */
  money?: import("../delivery/mail").MailMoney;
  mailTemplate?: BookingCancellationTemplate;
  replyTo?: string;
  attachments?: MailAttachment[];
  recipientRole: "invitee" | "operator";
  /** PUBLIC-006: when the invitee did the thing this mail answers. A stop recorded before then does not cover it. */
  inviteeActedAt?: string;
};
/** Marks the invitee's own copy only. Guests and hosts did not act, and a reminder is never an answer. */
export const askedByInvitee = (emails: BookingEmail[], at: string) =>
  emails.map(email => email.recipientRole === "invitee" && !email.guest ? { ...email, inviteeActedAt: at } : email);

export type BookingClaim = {
  /** What the first history entry says: why a shared page chose this person (TEAM-003), or that the desk went below the notice. */
  assignedBecause?: string;
  offerHostRevision?: string;
  clickIds?: ClickIds;
  embedded?: boolean;
  entitlement?: import("../payments/entitlement-repository").Redemption;
  /** PAY-003: the terms snapshot, card consent and balance-link salt a payment hold carries until confirmation. */
  money?: import("../payments").PendingMoney;
  attribution?: BookingAttribution;
  postBookingRedirectUrl?: string | null;
  bookingId: string;
  occurrenceId: string;
  nonceId: string;
  nonceHash: string;
  payloadHash: string;
  manageTokenId: string;
  manageTokenHash: string;
  manageTokenExpiresAt: string;
  event: EventTypeRecord;
  invitee: ValidatedInvitee;
  selection: BookingSelection;
  hostTimezone: string;
  hostDate: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
  /** The desk puts this visit beside another one on purpose. */
  besideAnother?: boolean;
  now: string;
  calendarPayload: Record<string, unknown> | undefined;
  emails: BookingEmail[];
};

/** Every detail that must change is named at once, with what to enter; a refused value itself is never repeated.
 * Only the desk may book a client without an email address: somebody who books themselves has to be answered. */
export function validateInvitee(event: EventTypeRecord, candidate: { name: string; email: string; answers: unknown }, phone: PhoneReading, desk = false): { invitee: ValidatedInvitee; issues?: undefined } | { invitee?: undefined; issues: FieldIssue[] } {
  const issues: FieldIssue[] = [];
  const name = candidate.name.trim();
  const email = candidate.email.trim().toLowerCase();
  if (name.length === 0 || name.length > 160) issues.push({ field: "name", message: "Name: enter the name the booking is for, up to 160 characters." });
  if (!isInviteeEmail(email) && !(desk && isNoAddressReference(email))) issues.push({ field: "email", message: `Email: enter an email address such as name@example.com${desk ? ", or leave it out for a client who has none" : ""}.` });
  const given = isRecord(candidate.answers) ? candidate.answers : {};
  const answers: InviteeAnswers = {};
  const questionKeys = new Set<string>();
  for (const question of event.questions) {
    if (!question.key) throw new Error("booking_question_key_missing");
    questionKeys.add(question.key);
    const value = given[question.key];
    if (value === undefined && !question.required) continue;
    const parsed = value === undefined ? undefined : validateAnswer(question, value, phone);
    if (parsed === undefined || (question.required && emptyAnswer(parsed))) issues.push({ field: `answers.${question.key}`, message: `${question.label}: ${answerInstruction(question, phone)}` });
    else answers[question.key] = parsed;
  }
  if (!isRecord(candidate.answers) || Object.keys(given).some((key) => !questionKeys.has(key))) issues.push({ field: "answers", message: questionKeys.size
    ? `Answers: send only this event's questions, by key: ${[...questionKeys].join(", ")}.` : "Answers: this event asks no questions, so send none." });
  return issues.length ? { issues } : { invitee: { name, email, answers } };
}

function answerInstruction(question: EventQuestionInput, phone: PhoneReading) {
  if (question.kind === "phone") return phoneInstruction(phone);
  if (question.kind === "text" || question.kind === "textarea") return `enter an answer of up to ${question.kind === "text" ? 500 : 4_000} characters.`;
  const options = question.options.map(option => option.label).join(", ");
  return question.kind === "single_choice" || question.kind === "dropdown" ? `choose one of: ${options}.` : `choose ${question.required ? "at least one" : "any"} of: ${options}.`;
}

function validateAnswer(question: EventQuestionInput, value: unknown, phone: PhoneReading): string | string[] | undefined {
  if (question.kind === "phone") {
    if (typeof value !== "string") return undefined;
    return value.trim() === "" ? "" : normalizePhoneNumber(value, phone);
  }
  if (question.kind === "text" || question.kind === "textarea") {
    if (typeof value !== "string") return undefined;
    const max = question.kind === "text" ? 500 : 4_000;
    return value.trim().length <= max ? value.trim() : undefined;
  }
  const choices = new Set(question.options.map((option) => option.value));
  if (question.kind === "single_choice" || question.kind === "dropdown") return typeof value === "string" && (choices.has(value) || (!question.required && value === "")) ? value : undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string") || new Set(value).size !== value.length || value.some((item) => !choices.has(item))) return undefined;
  return value as string[];
}

function emptyAnswer(value: string | string[]) {
  return Array.isArray(value) ? value.length === 0 : value.length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import { spanishConfirmationMail, type ConfirmationLanguage } from "../locales";
import type { CancellationPlan } from "../payments";
import { calendarStatus } from "../../shared/booking-status";
import { creditOutcome, type CreditKind } from "../../shared/credit-words";
import { nameAndAddress } from "../../shared/no-address";
import { inviteeCalendarUrl, renderBrandedMail, type BrandedMailAction, type BrandedMailFact, type BrandedMailInput } from "./branded-layout";
import { mailJoinActions } from "./mail-action-url";
import { bookingTimeFacts, previousBookingTimeFacts, timeFactsText } from "./booking-mail-times";
export { formatTimeRange } from "./booking-mail-times";

export type BookingMailDetails = {
  confirmationLanguage?: ConfirmationLanguage;
  hostName: string;
  eventTitle: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  inviteeTimezone: string;
  hostTimezone: string;
  lockedTimezone?: string;
  browserTimezone?: string | null;
  locationType: string;
  locationLabel: string;
  locationValue: string;
  meetingUrl?: string | null;
  calendarState: string;
  meetingState?: string;
  /** PAY-001: the amount paid through Stripe and its reference; PAY-003: a deposit's balance, a saved card and the
   * cancellation policy, and what a cancellation did about the money. */
  payment?: { amount: string; reference: string; businessName?: string; kind?: "payment" | "deposit" | "setup"; tax?: string; balance?: string; balanceDueAt?: string; balanceUrl?: string; policy?: string[]; notes?: string[] };
};

/** The payment lines of one mail, apart from its words: a business's own words go out with the same lines. */
export type MailMoney = { facts: BrandedMailFact[]; actions: BrandedMailAction[] };
const withMoney = (facts: BrandedMailFact[], actions: BrandedMailAction[] = []): { money?: MailMoney } => facts.length ? { money: { facts, actions } } : {};

/** A title that already says whom the visit is with is not told so again. A name inside another word, as Pat is in
 * "New patient visit", says nothing. */
const titleWithHost = ({ eventTitle, hostName }: Pick<BookingMailDetails, "eventTitle" | "hostName">) => {
  const name = hostName.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), inWord = "[\\p{L}\\p{M}\\p{N}-]";
  return new RegExp(`(?<!${inWord})${name}(?!${inWord})`, "iu").test(eventTitle) ? eventTitle : `${eventTitle} with ${hostName}`;
};

/** "Operator" is Dial's own word. A client and a colleague know them as the host. */
const byWhom = (actor: string) => actor === "an operator" ? "the host" : actor;

/** The host's side writes its reason to the client, so a colleague's copy says whether it reaches them. */
const whoseReason = (input: { recipientRole?: string; actor: string; reasonUntold?: boolean }) => input.recipientRole !== "operator" || input.actor !== "an operator" ? undefined
  : input.reasonUntold ? "Not told to the client" : "Told to the client";

const recipientZone = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }) => input.lockedTimezone ?? (input.recipientRole === "operator" ? input.hostTimezone : input.inviteeTimezone);
const dueText = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }) => input.payment?.balanceDueAt ? new Intl.DateTimeFormat("en-US", { timeZone: recipientZone(input), year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(input.payment.balanceDueAt)) : "";
const paymentLine = (payment: NonNullable<BookingMailDetails["payment"]>) => payment.kind === "setup" ? `Card saved with Stripe for the stated fees · Stripe reference ${payment.reference}` : `${payment.amount} paid${payment.reference ? ` · Stripe reference ${payment.reference}` : ""}`;
const paymentLabel = (payment: NonNullable<BookingMailDetails["payment"]>) => payment.kind === "deposit" ? "Deposit" : payment.kind === "setup" ? "Card" : "Payment";
const balanceLine = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }) => input.payment?.balance ? `${input.payment.balance} due by ${dueText(input)}` : "";
const paymentFacts = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }): BrandedMailFact[] => input.payment ? [
  ...(input.payment.businessName ? [{ label: "Business", value: input.payment.businessName }] : []),
  { label: paymentLabel(input.payment), value: paymentLine(input.payment) },
  ...(input.payment.tax ? [{ label: "Sales tax", value: input.payment.tax }] : []),
  ...(input.payment.balance ? [{ label: "Balance", value: balanceLine(input) }] : []),
  ...(input.payment.policy?.length ? [{ label: "Cancellation policy", value: input.payment.policy.join(" ") }] : []),
] : [];
const paymentText = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }) => input.payment ? [
  ...(input.payment.businessName ? [`\nBusiness: ${input.payment.businessName}`] : []),
  `\n${paymentLabel(input.payment)}: ${paymentLine(input.payment)}`,
  ...(input.payment.tax ? [`\nSales tax: ${input.payment.tax}`] : []),
  ...(input.payment.balance ? [`\nBalance: ${balanceLine(input)}`] : []),
  ...(input.payment.balanceUrl && input.recipientRole === "invitee" ? [`\nPay the balance: ${input.payment.balanceUrl}`] : []),
  ...(input.payment.policy?.length ? [`\nCancellation policy: ${input.payment.policy.join(" ")}`] : []),
].join("") : "";
const balanceAction = (payment: BookingMailDetails["payment"]): BrandedMailAction[] => payment?.balanceUrl ? [{ label: "Pay the balance", href: payment.balanceUrl }] : [];
// A change keeps what was paid; a cancellation states what Dial did about the money under the booking's policy.
const changeFacts = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }): BrandedMailFact[] => input.payment ? [{ label: paymentLabel(input.payment), value: paymentLine(input.payment) }, ...(input.payment.balance ? [{ label: "Balance", value: balanceLine(input) }] : []), { label: "Refunds and fees", value: input.payment.notes?.join(" ") || "What was paid carries over to the new time." }] : [];
const changeLines = (input: BookingMailDetails & { recipientRole?: "invitee" | "operator" }) => input.payment ? [`${paymentLabel(input.payment)}: ${paymentLine(input.payment)}`, ...(input.payment.balance ? [`Balance: ${balanceLine(input)}`] : []), input.payment.notes?.join(" ") || "What was paid carries over to the new time."] : [];

export type BookingCancellationTemplate = {
  kind: "booking-cancellation";
  hostName: string;
  actor: string;
  reason?: string;
  /** The client's own mail does not carry the reason: their address is stopped, or the business's saved words leave it out. */
  reasonUntold?: boolean;
  /** PAY-003: what the policy or the host decided. The sums are read when the letter is sent, because a refund can settle in between. */
  outcome?: CancellationPlan["outcome"];
  /** Dial 0.5.32 and earlier queued the sentences ready made. */
  payment?: { amount: string; reference: string; kind: "payment" | "deposit" | "setup"; notes: string[] };
};

export function bookingConfirmationMail(input: BookingMailDetails & {
  recipientRole: "invitee" | "operator";
  inviteeName: string;
  inviteeEmail: string;
  manageUrl?: string;
  answers: Array<{ label: string; value: string }>;
}) {
  if (input.recipientRole === "invitee" && !input.manageUrl) throw new TypeError("Invitee confirmation requires its manage capability");
  if (input.recipientRole === "invitee" && input.confirmationLanguage === "es") return { ...spanishConfirmationMail({ ...input, manageUrl: input.manageUrl!, renderedLocation: locationText(input), joinUrl: bookingJoinUrl(input), paymentFacts: paymentFacts(input), paymentText: paymentText(input) }), ...withMoney(paymentFacts(input), balanceAction(input.payment)) };
  const location = locationText(input);
  const timeFacts = bookingTimeFacts(input);
  const facts: BrandedMailFact[] = [
    { label: "Event", value: input.eventTitle },
    ...timeFacts,
    { label: "Duration", value: `${input.durationMinutes} minutes` },
    ...paymentFacts(input),
    { label: "Location", value: `${bookingLocationLabel(input)}: ${location}` },
    ...(input.recipientRole === "operator" ? [{ label: "Calendar setup", value: calendarStatus(input.calendarState) }] : []),
    ...input.answers.map(({ label, value }) => ({ label, value })),
  ];
  if (input.recipientRole === "operator") facts.push({ label: "Invitee", value: nameAndAddress(input.inviteeName, input.inviteeEmail) });
  const actions = joinAction(input);
  if (input.recipientRole === "invitee" && input.manageUrl) {
    actions.push({ label: "Manage booking", href: input.manageUrl });
    actions.push({ label: "Add to calendar", href: inviteeCalendarUrl(input.manageUrl) });
  }
  const payBalance = input.recipientRole === "invitee" ? balanceAction(input.payment) : [];
  actions.push(...payBalance);
  const answerText = input.answers.length ? `\n\nAnswers:\n${input.answers.map(({ label, value }) => `${label}: ${value}`).join("\n")}` : "";
  const joinText = bookingJoinUrl(input) ? `\n\nJoin session: ${bookingJoinUrl(input)}` : "";
  const summary = `${titleWithHost(input)}\n${timeFactsText(timeFacts)}\nDuration: ${input.durationMinutes} minutes${paymentText(input)}\nLocation: ${bookingLocationLabel(input)}: ${location}${input.recipientRole === "operator" ? `\nCalendar setup: ${calendarStatus(input.calendarState)}.` : ""}`;
  const text = input.recipientRole === "invitee"
    ? `${summary}${answerText}${joinText}\n\nManage this booking: ${input.manageUrl}\nAdd to calendar: ${input.manageUrl ? inviteeCalendarUrl(input.manageUrl) : ""}`
    : `${summary}${answerText}\n\nInvitee: ${nameAndAddress(input.inviteeName, input.inviteeEmail)}${joinText}`;
  // Keep the frame's plain values until delivery resolves the workspace brand.
  const confirmationLayout: BrandedMailInput = {
    businessName: input.hostName,
    heading: input.eventTitle,
    intro: input.recipientRole === "invitee" ? "Your booking is confirmed." : "A new booking is confirmed.",
    facts,
    actions,
  };
  return { text, html: renderBrandedMail(confirmationLayout), confirmationLayout, ...withMoney(paymentFacts(input), payBalance) };
}

export function bookingLinkReadyMail(input: BookingMailDetails & { manageUrl: string; meetingUrl: string }) {
  const timeFacts = bookingTimeFacts(input);
  const text = [
    `Your meeting link is ready: ${input.meetingUrl}`,
    "",
    `Event: ${input.eventTitle}`,
    `Host: ${input.hostName}`,
    timeFactsText(timeFacts),
    `Duration: ${input.durationMinutes} minutes`,
    `Location: ${bookingLocationLabel(input)}: ${input.meetingUrl}`,
    `Join session: ${input.meetingUrl}`,
    `Manage this booking: ${input.manageUrl}`,
    `Add to calendar: ${inviteeCalendarUrl(input.manageUrl)}`,
  ].join("\n");
  const html = renderBrandedMail({
    businessName: input.hostName,
    heading: "Your meeting link is ready",
    intro: "Join the confirmed booking using the meeting link below.",
    facts: [
      { label: "Event", value: input.eventTitle },
      ...timeFacts,
      { label: "Duration", value: `${input.durationMinutes} minutes` },
      { label: "Location", value: `${bookingLocationLabel(input)}: ${input.meetingUrl}` },
    ],
    actions: [
      ...mailJoinActions(input.meetingUrl),
      { label: "Manage booking", href: input.manageUrl },
      { label: "Add to calendar", href: inviteeCalendarUrl(input.manageUrl) },
    ],
  });
  return { text, html };
}

export function bookingReminderHtml(input: BookingMailDetails & {
  recipientRole: "invitee" | "operator";
  inviteeName: string;
  inviteeEmail: string;
  timeRange: string;
  location: string;
  manageUrl?: string;
}) {
  const actions = joinAction(input);
  if (input.recipientRole === "invitee" && input.manageUrl) {
    actions.push({ label: "Manage booking", href: input.manageUrl });
    actions.push({ label: "Add to calendar", href: inviteeCalendarUrl(input.manageUrl) });
  }
  return renderBrandedMail({
    businessName: input.hostName,
    heading: input.eventTitle,
    intro: "Booking reminder",
    facts: [
      { label: "Host", value: input.hostName },
      { label: `Time (${input.lockedTimezone ?? (input.recipientRole === "invitee" ? input.inviteeTimezone : input.hostTimezone)})`, value: input.timeRange },
      { label: "Duration", value: `${input.durationMinutes} minutes` },
      { label: bookingLocationLabel(input), value: input.location },
      ...(input.recipientRole === "operator" ? [{ label: "Calendar setup", value: calendarStatus(input.calendarState) }, { label: "Invitee", value: nameAndAddress(input.inviteeName, input.inviteeEmail) }] : []),
    ],
    actions,
  });
}

export function bookingChangeHtml(input: BookingMailDetails & {
  actor: string;
  previousInviteeTime: string;
  previousHostTime: string;
  previousLockedTime?: string;
  reason?: string;
  reasonUntold?: boolean;
  recipientRole: "invitee" | "operator";
  inviteeName: string;
  inviteeEmail: string;
  manageUrl?: string;
  /** Set when the booking went from one person to another; the sentence says what else changed. */
  handover?: { from: string; sentence: string; sameTime: boolean };
}) {
  const timeFacts = input.handover?.sameTime ? bookingTimeFacts(input) : [...previousBookingTimeFacts(input), ...bookingTimeFacts(input, "New")];
  const facts: BrandedMailFact[] = [
    { label: "Event", value: input.eventTitle },
    ...(input.handover ? [{ label: "With", value: `${input.hostName} (before: ${input.handover.from})` }] : []),
    ...timeFacts,
    { label: "Duration", value: `${input.durationMinutes} minutes` },
    { label: bookingLocationLabel(input), value: locationText(input) },
    ...changeFacts(input),
  ];
  const whose = whoseReason(input);
  if (input.reason) facts.push({ label: whose ?? "Reason", value: input.reason });
  if (input.recipientRole === "operator") facts.push({ label: "Calendar state", value: calendarStatus(input.calendarState) });
  if (input.recipientRole === "operator") facts.push({ label: "Invitee", value: nameAndAddress(input.inviteeName, input.inviteeEmail) });
  const actions = joinAction(input);
  if (input.recipientRole === "invitee" && input.manageUrl) {
    actions.push({ label: "Manage booking", href: input.manageUrl });
    actions.push({ label: "Add to calendar", href: inviteeCalendarUrl(input.manageUrl) });
  }
  const text = [
    input.handover ? `${input.handover.sentence}\nEvent: ${input.eventTitle}` : `${titleWithHost(input)} was rescheduled by ${byWhom(input.actor)}.`,
    timeFactsText(timeFacts),
    ...(input.reason ? [...(whose ? [`${whose}:`] : []), `Reason: ${input.reason}`] : []),
    ...(input.recipientRole === "operator" ? [`Calendar state: ${calendarStatus(input.calendarState)}.`] : []),
    `Duration: ${input.durationMinutes} minutes`,
    `${bookingLocationLabel(input)}: ${locationText(input)}`,
    ...changeLines(input),
    ...(bookingJoinUrl(input) ? [`Join session: ${bookingJoinUrl(input)}`] : []),
    ...(input.recipientRole === "operator" ? [`Invitee: ${nameAndAddress(input.inviteeName, input.inviteeEmail)}`] : []),
    ...(input.recipientRole === "invitee" && input.manageUrl ? [`Manage this booking: ${input.manageUrl}`, `Add to calendar: ${inviteeCalendarUrl(input.manageUrl)}`] : []),
  ].join("\n");
  const html = renderBrandedMail({
    businessName: input.hostName,
    heading: input.handover ? `Now with ${input.hostName}` : "Booking rescheduled",
    intro: input.handover?.sentence ?? `Booking rescheduled by ${byWhom(input.actor)}.`,
    facts,
    actions,
  });
  return { text, html, ...withMoney(changeFacts(input)) };
}

export function bookingCancellationMail(input: BookingMailDetails & {
  actor: string;
  reason?: string;
  reasonUntold?: boolean;
  recipientRole: "invitee" | "operator";
  inviteeName: string;
  inviteeEmail: string;
  credit?: { kind: CreditKind; returned: boolean };
}) {
  const reason = input.reason?.trim(), whose = reason && whoseReason(input);
  const reasonLines = [...(whose ? [`${whose}:`] : []), `Reason: ${reason || "No reason provided"}.`];
  const timeFacts = bookingTimeFacts(input, "Previous");
  const location = locationText(input);
  // The cancellation outcome already names the refund/fee amount. Keep its processor reference beside it
  // without repeating the original payment amount as though it were a second money movement.
  const amountInOutcome = input.payment?.notes?.some(note => note.includes(input.payment!.amount));
  const credit = input.credit && creditOutcome(input.credit.kind, input.credit.returned, input.recipientRole === "operator" ? "the client's" : "your");
  const moneyFacts = [...(amountInOutcome ? [{ label: "Stripe reference", value: input.payment!.reference }, { label: "Refunds and fees", value: input.payment!.notes!.join(" ") }] : changeFacts(input)), ...(credit ? [{ label: "Appointment credit", value: credit }] : [])];
  const moneyLines = [...(amountInOutcome ? [`Stripe reference: ${input.payment!.reference}`, input.payment!.notes!.join(" ")] : changeLines(input)), ...(credit ? [credit] : [])];
  const facts: BrandedMailFact[] = [
    { label: "Event", value: input.eventTitle },
    ...timeFacts,
    { label: "Duration", value: `${input.durationMinutes} minutes` },
    { label: "Location", value: `${bookingLocationLabel(input)}: ${location}` },
    ...moneyFacts,
    ...(input.recipientRole === "operator" ? [{ label: "Calendar state", value: calendarStatus(input.calendarState) }] : []),
  ];
  if (input.recipientRole === "operator") facts.push({ label: "Invitee", value: nameAndAddress(input.inviteeName, input.inviteeEmail) });
  const text = [
    `Booking cancelled by ${byWhom(input.actor)}.`,
    `Event: ${input.eventTitle}`,
    `Host: ${input.hostName}`,
    timeFactsText(timeFacts),
    `Duration: ${input.durationMinutes} minutes`,
    `Location: ${bookingLocationLabel(input)}: ${location}`,
    ...moneyLines,
    ...reasonLines,
    ...(input.recipientRole === "operator" ? [`Calendar state: ${calendarStatus(input.calendarState)}.`] : []),
    ...(input.recipientRole === "operator" ? [`Invitee: ${nameAndAddress(input.inviteeName, input.inviteeEmail)}`] : []),
  ].join("\n");
  const html = renderBrandedMail({
    businessName: input.hostName,
    heading: "Booking cancelled",
    intro: `Booking cancelled by ${byWhom(input.actor)}.`,
    paragraphs: reasonLines,
    facts,
  });
  return { subject: `Booking cancelled: ${input.eventTitle}`, text, html, ...withMoney(moneyFacts) };
}

export function bookingJoinUrl(input: Pick<BookingMailDetails, "locationType" | "locationValue" | "meetingUrl">) {
  return input.locationType === "google_meet" ? input.meetingUrl ?? undefined
    : input.locationType === "fixed_link" ? input.locationValue : undefined;
}

function joinAction(input: BookingMailDetails): BrandedMailAction[] {
  return mailJoinActions(bookingJoinUrl(input));
}

export function bookingLocationLabel(input: Pick<BookingMailDetails, "locationLabel" | "locationType" | "locationValue" | "meetingUrl">) {
  return bookingJoinUrl(input) ? input.locationLabel.replace(/\s*\(link on confirmation\)/giu, "").trim() : input.locationLabel;
}

function locationText(input: BookingMailDetails) {
  if (input.locationType === "google_meet") return input.meetingUrl ?? (input.meetingState === "failed" || input.calendarState === "failed" ? "Meeting link unavailable — contact the host." : "Google Meet link pending");
  return input.locationValue;
}

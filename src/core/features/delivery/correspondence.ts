import { appendInvitationManageLink, defaultCorrespondenceTemplates, renderCalendarCorrespondence, renderMailCorrespondence } from "../../shared/correspondence";
import type { MailMoney } from "./booking-mails";
import type { MailBrand } from "./mail-brand";
import { formatTimeRange } from "./booking-mail-times";
import { inviteeCalendarUrl, renderBrandedMail } from "./branded-layout";
import type { BookingCorrespondence } from "./correspondence-repository";

export function templatedCalendar<T extends { title: string; description: string; startAt: string; endAt: string; timeZone: string; inviteeEmail?: string }>(event: T, data?: BookingCorrespondence): T {
  if (!data) return event;
  const publicKeys = new Set(data.questions.filter(question => !question.private).map(question => question.key));
  const values = { ...data.values, "date and time": formatTimeRange(event.startAt, event.endAt, event.timeZone, true), answers: Object.fromEntries(Object.entries(data.values.answers).filter(([key]) => publicKeys.has(key))) };
  const rendered = data.configured ? renderCalendarCorrespondence(data.config, values, data.questions) : event;
  // The link mails the client their booking, so a client without an address gets none.
  if (!data.config.invitationManageLinkEnabled || !event.inviteeEmail) return { ...event, ...rendered };
  if (!data.invitationManageUrl) throw new TypeError("Calendar correspondence requires an invitation manage URL.");
  return { ...event, ...rendered, description: appendInvitationManageLink(rendered.description, data.invitationManageUrl) };
}

/** The built-in reschedule words say that the time moved, which may be untrue when the person changed. A business's own words stay. */
function handoverConfig({ config, questions }: BookingCorrespondence) {
  const { rescheduleSubject, rescheduleBody } = config.templates;
  return { ...config, templates: { ...config.templates, rescheduleSubject: rescheduleSubject ?? "Now with {host name}: {event name}",
    rescheduleBody: rescheduleBody ?? `${defaultCorrespondenceTemplates(questions).confirmationBody}\n\n{message}` } };
}

/** The mail in the business's saved words. Dial's own words stay where it saved none, and in a Spanish confirmation it has not rewritten. */
export function inBusinessWords(payload: Record<string, unknown>, kind: Parameters<typeof templatedMail>[1], data: BookingCorrespondence | undefined, manageUrl: string, brand?: MailBrand) {
  const localizedBuiltIn = kind === "confirmation" && payload.confirmationLanguage === "es"
    && !data?.config.templates.confirmationSubject && !data?.config.templates.confirmationBody;
  return data && !localizedBuiltIn ? templatedMail(payload, kind, data, manageUrl, kind === "confirmation" ? brand : undefined) : payload;
}

function templatedMail(payload: Record<string, unknown>, kind: "confirmation" | "reschedule" | "cancellation" | "reminder" | "rescheduleRequest" | "rescheduleRequestReminder", data: BookingCorrespondence, manageUrl: string, brand?: MailBrand) {
  const template = payload.mailTemplate as { reason?: unknown } | undefined;
  const values = { ...data.values, "manage link": manageUrl, message: typeof template?.reason === "string" ? template.reason : typeof payload.changeReason === "string" ? payload.changeReason : "" };
  const handover = kind === "reschedule" && typeof payload.personChanged === "string" ? payload.personChanged : undefined;
  const message = renderMailCorrespondence(handover ? handoverConfig(data) : data.config, kind, values, { questions: data.questions });
  if (handover) message.text = `${handover}\n\n${message.text}`;
  const calendarUrl = inviteeCalendarUrl(manageUrl), money = payload.money as MailMoney | undefined;
  // The words are the business's own. The sums, the refund rule and the private links are Dial's, and always go with them.
  const paid = money ? `\n\n${[...money.facts.map(({ label, value }) => `${label}: ${value}`), ...money.actions.map(({ label, href }) => `${label}: ${href}`)].join("\n")}` : "";
  const text = `${message.text}${paid}${message.text.includes(manageUrl) ? "" : `\n\nManage this booking: ${manageUrl}`}\nAdd to calendar: ${calendarUrl}`;
  return { ...payload, ...message, text, manageUrl, html: renderBrandedMail({ brand, businessName: data.values["host name"], heading: message.subject, paragraphs: [message.text], facts: money?.facts,
    actions: [{ label: "Manage booking", href: manageUrl }, { label: "Add to calendar", href: calendarUrl }, ...money?.actions ?? []] }) };
}

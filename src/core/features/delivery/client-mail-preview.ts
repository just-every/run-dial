import type { BookingEmail } from "../bookings";
import { inBusinessWords } from "./correspondence";
import { BookingCorrespondenceRepository, type VisitAnswer, type VisitFacts } from "./correspondence-repository";
import { inviteeCalendarUrl } from "./branded-layout";

/** Mail about a visit, written before anything is saved. `manageUrl` stands where the client's private link will. */
export type BookingMailDraft = { emails: BookingEmail[]; visit: VisitFacts; answers: VisitAnswer[]; bookingId: string | null; manageUrl: string };
export type ClientMail = { subject: string; text: string };

/** What the client and their guests would read. The send adds the business's saved words the same way. */
export async function clientMailPreview(binding: D1Database, draft: BookingMailDraft): Promise<{ client: ClientMail; guests?: ClientMail }> {
  const client = draft.emails.find(email => email.recipientRole === "invitee" && !email.guest);
  if (!client) throw new Error("A booking mail draft has no mail for its client.");
  const kind = client.messageKind;
  if (kind !== "confirmation" && kind !== "reschedule" && kind !== "cancellation") throw new Error("A booking mail draft has an unknown kind.");
  const saved = await new BookingCorrespondenceRepository(binding).draft(draft.visit, draft.answers, draft.bookingId);
  const written = inBusinessWords({ ...client }, kind, saved, draft.manageUrl), guest = draft.emails.find(email => email.guest);
  const shown = (mail: { subject?: unknown; text?: unknown }): ClientMail => ({ subject: String(mail.subject),
    text: String(mail.text).replaceAll(inviteeCalendarUrl(draft.manageUrl), "[their private calendar link]").replaceAll(draft.manageUrl, "[their private link]") });
  return { client: shown(written), ...(guest ? { guests: shown(guest) } : {}) };
}

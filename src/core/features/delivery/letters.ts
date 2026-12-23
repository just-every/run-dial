import type { DeliveryOutboxRecord } from "./repository";

const aboutTheirOwn = ["confirmation", "reschedule", "cancellation", "rescheduleRequest", "receipt", "invoice", "invitation_manage", "credit_code"];

/** PUBLIC-006: is this mail a letter, which a person can stop? Anything that is not known to be their own business is.
 * Their own are: an appointment and its reminders, a request or approval they wait for, money, a link they asked for, and
 * the team's work notices. Letters are workflow messages, poll invitations and reminders, and a second nudge to pick a new time. */
export function isLetter(record: Pick<DeliveryOutboxRecord, "kind" | "requestId">, payload: Record<string, unknown>) {
  if (record.kind === "reminder" || record.requestId || payload.recipientRole === "operator" || payload.guest === true
    || payload.approvalRequestId || payload.clientRememberId) return false;
  return !aboutTheirOwn.includes(String(payload.messageKind));
}

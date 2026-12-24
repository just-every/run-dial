import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import type { BookingRecord } from "../core/features/bookings";
import { noAddress } from "../core/shared/no-address";
import { customerTimes, replyFacts } from "./reply-facts";
import { resourceText } from "./resource-definition";

const again = "add # and a short name to message.reference, such as #2, and use a new idempotency_key";

/** One reference makes one booking, and only for the client it was made for. Naming it for somebody else would answer
 * with a stranger's visit and book nothing, so that is refused without a word about the other one. */
export function requireSameClient(made: BookingRecord, email: string | undefined, name: string) {
  // Without an address the conversation itself says who it is, so the same name in it is the same client.
  const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
  if (email ? same(made.inviteeEmail, email) : noAddress(made.inviteeEmail) && same(made.inviteeName, name)) return;
  throw new ToolRefusal("message_used", "This message.reference already made a booking for another client, so nothing was booked or sent for this one.", {
    field: "message.reference", next: `Check that this is the right conversation. If it is, and this client is to have a visit too, ${again}.`,
  });
}

/** What the owner reads when a request names a conversation that has its booking. */
export const madeWords = (made: BookingRecord) => {
  const { start, timezone } = customerTimes(made);
  return `This conversation already made a booking for ${start} (${timezone})${made.state === "cancelled" ? ", which has since been cancelled" : ""}. Nothing more is booked or sent.`;
};

/** The answer to a repeat: the booking as it stands now, and how to get one more. */
export const alreadyMade = (made: BookingRecord) => ({
  notices: { sent: false, queued: false, next: made.state === "cancelled"
    ? `This conversation already made this booking and it has since been cancelled, so they have no visit from it. Nothing was booked or sent now. If they want to come after all, book again: ${again}.`
    : `This conversation already made this booking, so nothing was booked or sent now. Compare it with what they ask. If they want one more visit, ${again}.` },
  more: { alreadyMade: true, inviteeName: resourceText(made.inviteeName), reply: replyFacts(made) },
});

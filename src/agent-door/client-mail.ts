import type { ApprovalSummary, ToolContext } from "../../modules/agent-door/types.ts";
import { clientMailPreview, type BookingMailDraft } from "../core/features/delivery";
import { resolveDisplayTimezone } from "../core/shared/timezone-lock";
import { localTime } from "./reply-facts";

/** The mail an agent's own action sends to a client, by kind. The owner reads the sentence beside the yes, so it says
 * all that a lasting yes allows. A lasting yes stands for the name: give a kind a new name when what it allows grows. */
const kinds = {
  book: ["dial.booking.confirm", "Agents may book a client into a free event type you published. Dial emails the client the confirmation, a private link to move or cancel, and the reminders."],
  move: ["dial.booking.move", "Agents may move a client’s booking, or give it to another person here. Dial emails the client and their guests about it, and the client’s mail can carry any reason the agent gives."],
  cancel: ["dial.booking.cancel", "Agents may cancel a client’s booking. Dial emails the client and their guests about it, and the client’s mail can carry any reason the agent gives."],
} as const;

/** `reached` finds the addresses of the client and their guests this call would write to. None needs no yes. */
export function firstAsk<Args>(action: keyof typeof kinds, reached: (args: Args, ctx: ToolContext) => Promise<string[]>) {
  const [name, sentence] = kinds[action];
  return { words: { [name]: sentence }, kind: async (args: Args, ctx: ToolContext) => (await reached(args, ctx)).length ? name : null };
}

/** The exact words that would go out, and to whom. Hosts read their own copy, so they are named beside it instead. */
export async function outgoing(ctx: ToolContext, draft: BookingMailDraft, reached: string[]): Promise<Pick<ApprovalSummary, "text" | "recipients">> {
  if (!reached.length) return {};
  // Only the guests of a client who has no address are written to. They get Dial's own short notice.
  if (!draft.emails.some(email => email.recipientRole === "invitee" && !email.guest)) return { recipients: reached };
  const { client, guests } = await clientMailPreview(ctx.db, draft), written = ({ subject, text }: typeof client) => `Subject: ${subject}\n\n${text}`;
  const to = draft.emails.filter(email => email.recipientRole === "invitee" && reached.some(address => address.toLowerCase() === email.to.toLowerCase()));
  return { recipients: reached, text: [...(to.some(email => !email.guest) ? [written(client)] : []),
    ...(guests && to.some(email => email.guest) ? [`To the guests\n${written(guests)}`] : [])].join("\n\n") };
}

/** A visit's start as the host reads it, and as the client does where their clock differs. */
export function visitTime({ startAt, hostTimezone, lockedTimezone, inviteeTimezone }: BookingMailDraft["visit"]) {
  const theirs = resolveDisplayTimezone(lockedTimezone, inviteeTimezone), here = localTime(startAt, hostTimezone), there = localTime(startAt, theirs);
  return `${here} (${hostTimezone})${here === there ? "" : `, for the client ${there} (${theirs})`}`;
}

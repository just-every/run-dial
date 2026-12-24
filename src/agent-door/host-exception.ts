import { z } from "zod";
import type { ToolContext } from "../../modules/agent-door/types.ts";
import type { BookingRecord } from "../core/features/bookings/types";
import { firstAsk } from "./client-mail";
import { changeClosed } from "./reply-facts";

/** The change limit is a promise to the host about clients. The host may set it aside for one visit, as they can in
 * Dial itself. An agent that says so waits for the owner's yes, also where no client is emailed. */
export const hostException = z.boolean().optional().describe("true when the host themselves decided this change although the client's own time to change the booking has ended, for example because somebody is ill. The owner is asked first. Never pass it for a client's own request.");

type Action = "reschedule" | "cancel";
type Call = { hostException?: boolean };
const kinds = {
  reschedule: ["dial.booking.move_past_limit", "Agents may move a client’s booking, or give it to another person here, after the client’s own time to change it has ended, when the agent says that you decided so. Dial emails the client and their guests about it, and the client’s mail can carry any reason the agent gives, unless the agent says somebody else tells them."],
  cancel: ["dial.booking.cancel_past_limit", "Agents may cancel a client’s booking after the client’s own time to cancel it has ended, when the agent says that you decided so. Dial emails the client and their guests about it, and the client’s mail can carry any reason the agent gives, unless the agent says somebody else tells them."],
} as const;

/** An event open for requests only gives a client no times to move to. That is no limit that ended: its moves are agreed. */
const closed = (booking: BookingRecord, action: Action) =>
  Boolean(action === "reschedule" ? booking.changePolicy?.rescheduleReason && booking.changePolicy.rescheduleReason !== "times_agreed_with_host" : booking.changePolicy?.cancellationReason);

/** The owner's first yes for a change: one for mail to clients, and one of its own for a change past the limit. */
export function changeStanding<Args extends Call>(action: Action, reached: (args: Args, ctx: ToolContext) => Promise<string[]>, read: (args: Args, ctx: ToolContext) => Promise<BookingRecord>) {
  const mail = firstAsk(action === "reschedule" ? "move" : "cancel", reached), [name, sentence] = kinds[action];
  return { words: { ...mail.words, [name]: sentence },
    kind: async (args: Args, ctx: ToolContext) => args.hostException && closed(await read(args, ctx), action) ? name : mail.kind(args, ctx) };
}

/** Refuses a change past the client's limit, except one the host decided. `carriedOut` is the write itself, which needs the yes. */
export function withinLimit(booking: BookingRecord, action: Action, args: Call, ctx: ToolContext, carriedOut: boolean): { pastClientLimit?: true } {
  if (!closed(booking, action)) return {};
  if (!args.hostException) throw changeClosed(booking, action, "ask");
  if (carriedOut && !ctx.approvers.length && !ctx.standing) throw changeClosed(booking, action, "in_dial");
  return { pastClientLimit: true };
}

export const pastLimitItem = (booking: BookingRecord, action: Action) =>
  closed(booking, action) ? [`After the client's own time to ${action === "reschedule" ? "move" : "cancel"} it, as the host's exception`] : [];

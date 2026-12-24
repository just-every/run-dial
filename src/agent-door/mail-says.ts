import type { ClientMailKind } from "../core/features/delivery";

export type Action = "book" | "move" | "cancel";
export const noticeKinds = { book: "confirmation", move: "reschedule", cancel: "cancellation" } as const satisfies Record<Action, ClientMailKind>;

const builtIn = { book: "the service, time, place, their answers and a private link to move or cancel",
  move: "the new and the old time, any reason you gave and their private link", cancel: "that the booking is cancelled, with its time and any reason you gave" } as const;
const facts = [["event name", "the service"], ["date and time", "the time"], ["location", "the place"], ["answers", "their answers"], ["message", "any reason you gave"]] as const;
/** What a client would look for in each mail. The answers matter once, and no reason belongs to a new booking. */
const wanted: Record<Action, readonly string[]> = { book: ["event name", "date and time", "location", "answers"], move: ["event name", "date and time", "location", "message"], cancel: ["event name", "date and time", "message"] };
const listed = (words: string[]) => words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/** What the client's mail tells them, as the agent that caused it may repeat it. `names` is what the business's own saved
 * words contain, and undefined while Dial's built-in words go out. The private link is always added. `agreedTimes` is an
 * event open for requests only, where that link moves nothing. */
export function mailSays(action: Action, names: ReadonlySet<string> | undefined, agreedTimes = false) {
  if (!names) return { says: action === "book" && agreedTimes ? "the service, time, place, their answers and a private link to cancel. For another time they ask the host" : builtIn[action], gaps: "Dial's own wording gives no price or notice period, and the mail answers nothing else they asked: reply with that alone, from the facts in reply." };
  const has = facts.filter(([name]) => names.has(name)).map(([, words]) => words), lacks = facts.filter(([name]) => wanted[action].includes(name) && !names.has(name)).map(([, words]) => words);
  return { says: `the ${noticeKinds[action]} in the business's own saved words, with ${listed([...has, "their private link"])}`,
    gaps: `${lacks.length ? `Those words leave out ${listed(lacks)}. ` : ""}If they ask for something the mail does not say, reply with that alone, from the facts in reply.` };
}

/** The agent's reason as the owner reads it on a request. It says so when the client will not read it. */
export const reasonLine = (reason: string | undefined, names: ReadonlySet<string> | undefined) =>
  !reason ? [] : [names && !names.has("message") ? `Reason, which the client's mail leaves out: ${reason}` : `Reason: ${reason}`];

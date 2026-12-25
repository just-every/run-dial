/** The managed mail service answers a definite refusal with a code and sometimes a reason. Dial records them as
 * `code` or `code:reason`. A code that is not explained here stays readable as itself. */
type Explained = { explanation: string; next: string; retry: boolean };

const refusals: Record<string, Explained> = {
  "business_mail_recipient_forbidden:outside_mail_off": { retry: true,
    explanation: "The owner has not turned on mail to customers. Nothing was sent.",
    next: "Keep the message as a draft and ask the owner to turn on mail to customers. The host can then retry this delivery in Dial." },
  business_mail_recipient_opted_out: { retry: false,
    explanation: "This person asked not to be written to. Nothing was sent.",
    next: "Do not write to this person again. If it was about their own appointment, tell them another way. The mail service keeps this stop, also when it is lifted in Dial." },
  business_mail_recipient_did_not_ask: { retry: false,
    explanation: "This person reported that they did not ask for this mail. Nothing was sent.",
    next: "Do not write to this person again." },
  business_mail_reply_address_forbidden: { retry: true,
    explanation: "The business's reply address was not accepted. Nothing was sent.",
    next: "Ask the owner to correct the reply address. The host can then retry this delivery in Dial." },
};
const local: Record<string, Explained> = {
  recipient_stopped: { retry: true,
    explanation: "Dial's email to this address is stopped. Nothing was sent.",
    next: "Do not write to this person. Only an owner or admin can lift the stop, in Settings under Blocked addresses." },
  reminders_off: { retry: false,
    explanation: "This client asked for no reminders, so this one was set aside. Their confirmations, changes and cancellations still go.",
    next: "Nothing to mend. If they want reminders again, turn them on with dial.clients.reminders." },
  reminders_resting: { retry: false,
    explanation: "The reminders of this visit rest, so this one is held back. Everything else about the visit still goes.",
    next: "Nothing to mend. Moving the visit ends the rest. If it takes place at its old time after all, wake them with dial.bookings.rest_reminders." },
  reminder_time_passed: { retry: false,
    explanation: "The reminders of this visit were resting when this one was due, so it was not sent.",
    next: "Nothing to mend." },
  mail_off: { retry: true,
    explanation: "Mail is turned off for this Dial installation. Nothing was sent.",
    next: "Ask the owner to connect mail. The host can then retry this delivery in Dial." },
};

/** These concern one recipient or one address. They say nothing about whether the mail connection works. */
export const isMessageRefusal = (recorded: string | undefined) => recorded !== undefined && Object.hasOwn(refusals, recorded);
export const neverRetried = Object.keys(refusals).filter(code => !refusals[code].retry);

/** A held-back letter is recorded with the time and place of the stop: `letter_stopped:<time> <where>`. */
const letterStop = /^letter_stopped:(\d{4}-\d{2}-\d{2})\S* ?(.*)$/s;

export function explainMailFailure(recorded: string | null) {
  const [, day, where] = letterStop.exec(recorded ?? "") ?? [];
  if (day) return { lastErrorCode: "letter_stopped",
    explanation: `This person said on ${day} that they want no letters${where ? ` (${where})` : ""}. Nothing was sent.`,
    next: "Do not write to this person. Only an owner or admin can lift the stop, in Settings under Blocked addresses." };
  const [code, reason] = (recorded ?? "").split(":");
  const known = recorded === null ? undefined : Object.hasOwn(refusals, recorded) ? refusals[recorded] : Object.hasOwn(local, recorded) ? local[recorded] : undefined;
  return { lastErrorCode: code || null, ...(reason ? { lastErrorReason: reason } : {}),
    ...(known ? { explanation: known.explanation, next: known.next } : {}) };
}

const safe = /^[a-z][a-z0-9_]{2,63}$/;
/** Only a plain code and reason leave the response. Any other body may hold private text and is dropped. */
export function recordedRefusal(body: unknown): string | undefined {
  const record = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const outer = record(body), inner = record(outer.error);
  const code = [outer.error, inner.code, outer.code].find(value => typeof value === "string");
  const reason = inner.reason ?? outer.reason;
  if (typeof code !== "string" || !safe.test(code) || code === "forbidden" || code === "unauthorized") return undefined;
  return typeof reason === "string" && safe.test(reason) ? `${code}:${reason}` : code;
}

/** A reminder held back because its client asked for none. It is not a stop of letters: everything else still goes. */
export const remindersOff = "reminders_off";
/** A reminder of a visit that is off but has no new time yet. It belongs to the visit's present time, so a move ends the rest. */
export const remindersResting = "reminders_resting";
/** Dial set these messages aside because the booking moved, was cancelled or waits for a new time, because its reminders
 * rest or were woken too late, or because the client wants no reminders. They were never due any more, so nobody reads
 * them as a failed delivery. */
export const setAsideCodes = ["superseded_occurrence", "booking_cancelled", "reschedule_requested", remindersOff, remindersResting, "reminder_time_passed"] as const;

export const setAsideSql = `(${setAsideCodes.map(code => `'${code}'`).join(", ")})`;

export const wasSetAside = (delivery: { state: string; lastErrorCode: string | null }) =>
  delivery.state === "failed" && setAsideCodes.some(code => code === delivery.lastErrorCode);

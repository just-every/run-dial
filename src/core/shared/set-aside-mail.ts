/** A reminder held back because its client asked for none. It is not a stop of letters: everything else still goes. */
export const remindersOff = "reminders_off";
/** Dial set these messages aside because the booking moved, was cancelled or waits for a new time, or because the
 * client wants no reminders. They were never due any more, so nobody reads them as a failed delivery. */
export const setAsideCodes = ["superseded_occurrence", "booking_cancelled", "reschedule_requested", remindersOff] as const;

export const setAsideSql = `(${setAsideCodes.map(code => `'${code}'`).join(", ")})`;

export const wasSetAside = (delivery: { state: string; lastErrorCode: string | null }) =>
  delivery.state === "failed" && setAsideCodes.some(code => code === delivery.lastErrorCode);

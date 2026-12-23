import type { BookingRecord } from "../core/features/bookings/types";
import type { EventTypeRecord } from "../core/features/event-types";
import { resolveDisplayTimezone } from "../core/shared/timezone-lock";
import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { resourceText } from "./resource-definition";

/** A time as a person says it, on a 24-hour clock: "Thursday 15 July 2027 at 14:00". */
export function localTime(instant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)!.value;
  return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")} at ${part("hour")}:${part("minute")}`;
}

const zoneOf = (booking: BookingRecord) => resolveDisplayTimezone(booking.lockedTimezone, booking.inviteeTimezone);

/** The booking's times where the customer is, and until when they or an agent may still change it. */
export function customerTimes(booking: BookingRecord, now = Date.now()) {
  const timezone = zoneOf(booking), { startAt } = booking.occurrence, policy = booking.changePolicy;
  return {
    timezone, start: localTime(startAt, timezone),
    ...(booking.state === "cancelled" || Date.parse(startAt) <= now ? {} : {
      canMove: policy?.rescheduleAllowed ?? true, moveUntil: localTime(policy?.rescheduleCutoffAt ?? startAt, timezone),
      canCancel: policy?.cancellationAllowed ?? true, cancelUntil: localTime(policy?.cancellationCutoffAt ?? startAt, timezone),
    }),
  };
}

/** What an answer to the customer needs. These tools only act on bookings without a payment or fee. */
export function replyFacts(booking: BookingRecord, event?: EventTypeRecord) {
  return {
    ...customerTimes(booking), service: resourceText(booking.eventTitle), durationMinutes: booking.durationMinutes,
    place: resourceText(booking.locationLabel), ...(event ? { serviceDescription: resourceText(event.description) } : {}),
    payment: "Dial took no payment and charges no fee for this booking. A price paid elsewhere is only in the service description.",
  };
}

/** The customer's own time limit has passed. Say which and when, so that the answer to them is true, and how the host's
 * own exception is made: with the owner's yes, or in Dial where company policy lets no call wait for one. */
export function changeClosed(booking: BookingRecord, action: "reschedule" | "cancel", exception: "ask" | "in_dial") {
  const policy = booking.changePolicy!, timezone = zoneOf(booking), doing = action === "reschedule" ? "move" : "cancel";
  const inDial = `the host can ${doing} it in Dial: on the booking's page, ${action === "reschedule" ? "press Reschedule booking" : "open More and press Cancel booking"}`;
  const next = exception === "ask"
    ? `The booking stands. If the customer asked, tell them that and leave any exception to the host. If the host decided this themselves, repeat the call with hostException true and Dial asks the owner first, or ${inDial}.`
    : `The booking stands. Company policy lets this agent write to customers without asking, so this call did not wait for the owner's yes, which an exception needs. Instead ${inDial}.`;
  if (action === "reschedule" && policy.rescheduleReason === "reschedule_limit")
    return new ToolRefusal("policy_blocked", `The customer has used every move this event allows (${policy.effectivePolicy.maxInviteeReschedules}).`, { next });
  const closedAt = action === "reschedule" ? policy.rescheduleCutoffAt : policy.cancellationCutoffAt;
  const minutes = action === "reschedule" ? policy.effectivePolicy.rescheduleCutoffMinutes : policy.effectivePolicy.cancellationCutoffMinutes;
  const notice = minutes % 60 ? `${minutes} minutes` : `${minutes / 60} hours`;
  return new ToolRefusal("policy_blocked", `The time to ${doing} this booking ended ${localTime(closedAt, timezone)} (${timezone}), ${notice} before its start on ${localTime(booking.occurrence.startAt, timezone)}.`, { next });
}

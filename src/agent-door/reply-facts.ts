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

/** The customer's own time limit has passed. Say which and when, so that the answer to them is true. */
export function changeClosed(booking: BookingRecord, action: "reschedule" | "cancel") {
  const policy = booking.changePolicy!, timezone = zoneOf(booking), doing = action === "reschedule" ? "move" : "cancel";
  const next = `The booking stands. Tell the customer that, and leave any exception to the host, who can ${doing} it in Dial.`;
  if (action === "reschedule" && policy.rescheduleReason === "reschedule_limit")
    return new ToolRefusal("policy_blocked", `The customer has used every move this event allows (${policy.effectivePolicy.maxInviteeReschedules}).`, { next });
  const closedAt = action === "reschedule" ? policy.rescheduleCutoffAt : policy.cancellationCutoffAt;
  const minutes = action === "reschedule" ? policy.effectivePolicy.rescheduleCutoffMinutes : policy.effectivePolicy.cancellationCutoffMinutes;
  const notice = minutes % 60 ? `${minutes} minutes` : `${minutes / 60} hours`;
  return new ToolRefusal("policy_blocked", `The time to ${doing} this booking ended ${localTime(closedAt, timezone)} (${timezone}), ${notice} before its start on ${localTime(booking.occurrence.startAt, timezone)}.`, { next });
}

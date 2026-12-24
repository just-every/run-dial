import { ToolRefusal } from "../../modules/agent-door/errors.ts";
import { issueText, type FieldIssue } from "../core/shared/field-issues";
import type { SameName } from "../core/features/bookings/desk-client";
import type { PhoneReading } from "../core/shared/phone";
import { resourceText } from "./resource-definition";

// Keep native result codes exhaustive and independent of private request values.
const answers = {
  not_found: ["A required Dial record is missing or unavailable to this host.", "Check the current host and use the relevant list tool to find the record."],
  event_not_found: ["No event type here has this id.", "Find the event's own id with dial.event.list. The id of a person, a booking or a shared page is not an event's."],
  event_unavailable: ["This event does not accept direct bookings.", "Check its publication and request settings with dial.event.get."],
  host_profile_required: ["This lookup requires a host profile.", "Check dial.profile.get and have the host complete setup in Dial."],
  profile_not_configured: ["The host profile has no time zone for this override.", "Have the host set a time zone in Dial before editing dates."],
  profile_timezone_invalid: ["The host profile has an invalid time zone.", "Check dial.profile.get and correct the profile to use an IANA time zone."],
  override_in_past: ["The override date has passed in the host's time zone.", "Choose today or a later date in the host's time zone."],
  invalid_override: ["The date override has invalid availability windows.", "Check the host date and supply ordered, non-overlapping time ranges."],
  schedule_not_found: ["The named schedule is unavailable.", "Find the current schedule ID with dial.availability.list_schedules."],
  hours_changed: ["Somebody else changed these hours at the same moment, so this change was not saved. Theirs stands.", "Read dial.availability.get_hours again, keep what it lists now, add your change and send the whole list again."],
  start_not_found: ["The source event for copying hours is unavailable.", "Check startFrom against the events in dial.availability.get_hours."],
  invalid_time: ["The proposed start time is invalid.", "Supply startAt as a UTC timestamp with at most millisecond precision."],
  invalid_duration: ["This event does not offer the requested duration.", "Read dial.event.get and choose an offered duration in minutes."],
  calendar_unavailable: ["Dial could not complete the calendar check.", "Check dial.calendar.health and confirm that the operation supports this event's calendar requirements."],
  link_used: ["The booking link has already been used.", "Check dial.booking_links.list for an active link for this event."],
  link_expired: ["The booking link has expired.", "Check dial.booking_links.list for an active link for this event."],

  revision_conflict: ["The booking has changed since it was read.", "Read dial.bookings.read again and check the current occurrence and attendance mark before making changes."],
  payment_required: ["This booking needs payment handling that this tool cannot perform.", "Leave the payment and booking change to an authorised person in Dial."],
  not_available: ["This booking cannot be changed through this tool in its current state.", "Check the occurrence and open requests with dial.bookings.read, then refer the change to the host."],
  moved_in_booking: ["This booking moved in from another scheduler, which still owns the invitee's confirmation, change link and reminders.", "Have the invitee or host change it there with the original link. Then take a new capture, bring it in with dial.move_in.preview and settle the difference with dial.move_in.settle. If the old scheduler is closed, the host changes it in Dial, which emails the invitee if Dial has an address for them."],
  policy_blocked: ["The event's booking policy prevents this change.", "Check the change limits with dial.event.get_policy and leave any exception to the host."],
  invalid_timezone: ["The booking time or invitee time zone is invalid.", "Use a UTC startAt and a canonical IANA inviteeTimezone."],
  slot_invalid: ["The requested time does not meet the event's availability rules.", "Use dial.availability.diagnose to check the time and dial.availability.slots to find alternatives."],
  location_differs: ["The other person's event does not offer the place this booking has, and offers no single fixed place instead. Nothing was changed.", "Compare the locations of both events with dial.event.get. Give the other person's event the same location, or one fixed one, then move the booking again."],
  slot_taken: ["The requested time is no longer available.", "Refresh dial.availability.slots and confirm a new time with the invitee."],
  blocked: ["Dial blocks bookings for this invitee.", "Stop this booking and refer the restriction to the workspace owner."],
  payload_mismatch: ["An earlier booking attempt used different details with this key.", "Check dial.bookings.list for the original booking before starting a separate request."],
  attempt_erased: ["The earlier booking attempt was erased.", "Do not recreate the erased booking or retry this attempt."],
  not_started: ["This time is still to come, so the visit has not taken place yet. Nothing was booked.", "Leave alreadyTookPlace out to book it, or correct startAt to when the visit started."],
  request_not_eligible: ["This time request is not waiting for an answer, or it is another client's or another event's. Nothing was booked.", "Read it with dial.requests.read. Use the event and the email address it names, or leave requestId out."],
  not_ended: ["The booking has not ended yet.", "Wait until the occurrence ends and verify attendance before marking it."],
  desk_money_in_future: ["This day is still to come where the visit takes place, so nothing can have been paid on it yet. Nothing was written.", "Give the day the money was paid, today or earlier. The visit itself may be later."],

  invalid_period: ["The report starts after its end date.", "Use a fromDate on or before throughDate in the host's time zone."],
  teammate_address: ["This address belongs to a teammate in this workspace.", "Check the address. A teammate manages their own notifications in Dial."],
  association_conflict: ["The booking already has a different current link, or cannot be linked.", "Read opportunityAssociation with dial.bookings.outcomes. To change or withdraw it, repeat with its id as supersedes and its installationId."],
  unknown_client: ["Dial has no client with this reference. They may have been erased, and an erased client does not come back. Nothing was booked.", "Look for the client with dial.bookings.list and their name or telephone number. For somebody new, leave email out."],
  no_address: ["This client has no email address, so Dial writes nothing to them already.", "If they want no contact at all, write that down with dial.clients.add_note, so that nobody rings them."],
  client_has_address: ["This client already has an email address. Nothing was changed.", "Read it with dial.clients.history. When a client changes to another address, book the next visit with the new one and join the two with dial.clients.merge."],
  address_in_use: ["Another client in Dial already has this address. Nothing was changed, because two people in one household may share one.", "Compare the two with dial.clients.history. If they are the same person, join them with dial.clients.merge. If not, leave this client without an address."],
  client_not_found: ["The client is unavailable to this host.", "Check the current client and any merged aliases with dial.clients.list."],
  client_identical: ["Both addresses identify the same client.", "Use dial.clients.list to verify that the source and target are distinct clients."],
  field_not_found: ["The custom field is unavailable for this record.", "Check the entity and field ID with dial.custom_fields.list."],
  invalid_field_value: ["The value does not match the custom field definition.", "Read the field type and allowed choices with dial.custom_fields.list."],
} satisfies Record<string, [message: string, next: string]>;

export function missingEvent() {
  const [message, next] = answers.event_not_found;
  return new ToolRefusal("not_found", message, { next });
}

/** Names every detail to mend and how. `phone` is how this business's local numbers are read. */
export function invalidDetails(issues: FieldIssue[], phone: PhoneReading | undefined) {
  const howRead = !phone || phone.from === "profile" ? "" : phone.country
    ? ` Local phone numbers are read as ${phone.country} numbers, ${phone.from === "timezone" ? "from the host's time zone" : "because the host's time zone names no country"}. If the business is in another country, set country with dial.profile.save.`
    : " Several countries share the host's time zone, so only numbers with their country code can be read. To accept local numbers, set the business's country with dial.profile.save.";
  return new ToolRefusal("invalid_answers", resourceText(issueText(issues)), { field: issues[0]?.field, problems: issues.map(({ field, message }) => ({ field, message: resourceText(message) })),
    next: `Correct ${issues.map(issue => issue.field).join(", ")} and book again; nothing was booked. dial.event.get lists the questions, answers and locations.${howRead}` });
}

/** Others already have this name. Joining two people on a name would show one of them the other's history. */
export function clientUnclear(sameName: SameName[]) {
  return new ToolRefusal("client_unclear", "Another client already has this name, and without an email address Dial cannot tell whether this is the same person. Nothing was booked.", {
    field: "email", sameName: sameName.map(({ client, name, phone, visits, lastVisit }) => ({ client, name: resourceText(name), phone, visits, lastVisit })),
    next: "Compare the telephone number and last visit in sameName, and ask if you are not sure. If it is one of them, book again with their client value as email. If it is somebody new, book again with newClient true and their telephone number as phone." });
}

/** Which rules the time breaks. The minimum notice alone is one the desk may go below on purpose, and so is a time another visit has. */
export function unavailableTime(reasons: string[], passed: boolean, tookPlace = false) {
  const [message, next] = answers.slot_invalid;
  const taken = reasons.includes("dial_booking") && reasons.every(reason => ["dial_booking", "buffer", ...tookPlace ? ["calendar_busy"] : []].includes(reason));
  if (taken && (tookPlace || !passed)) return new ToolRefusal("slot_invalid", "Another visit stands at this time. Nothing was changed.", { reasons, next: tookPlace
    ? "Check with dial.bookings.list that this visit is not already written down. If both really took place, repeat the call with besideAnother true."
    : "Find a free time with dial.availability.slots. Only when the desk wants two visits side by side on purpose, repeat the call with besideAnother true: Dial then shows both as a double place." });
  if (passed && reasons.includes("minimum_notice")) return new ToolRefusal("slot_invalid", "This time has already passed, so nobody can be booked into it.", { reasons,
    next: "Find a time still to come with dial.availability.slots. If the visit already took place, such as a walk-in, write it down with dial.bookings.create and alreadyTookPlace true." });
  return new ToolRefusal("slot_invalid", message, { reasons, next: reasons.length === 1 && reasons[0] === "minimum_notice"
    ? "The time is free but inside the event's minimum notice, which protects the host from late bookings. If the desk means to use it anyway, repeat the call with belowNotice true. Otherwise find a later time with dial.availability.slots." : next });
}

/** The commonest reason a booking is not available for a change, and one that no waiting or reading mends. */
export const bookingStarted = () => new ToolRefusal("not_available", "This booking's start time has passed, so it can no longer be moved or cancelled.", {
  next: "Once it has ended, record whether the client came with dial.bookings.attendance. For another visit, make a new booking with dial.bookings.create.",
});

export function refusal(code: keyof typeof answers) {
  const [message, next] = answers[code];
  return new ToolRefusal(code, message, { next });
}

import type { FieldIssue } from "../../shared/field-issues";
import { normalizePhoneNumber, phoneInstruction, type PhoneReading } from "../../shared/phone";
import { inviteePhonePrompt, locationIssue, offeredLocations } from "./locations";
import type { EventTypeRecord } from "./repository";

/** The place an invitee chose, with a phone number read for the business and stored in its one international form. */
export function resolveBookingLocation(event: EventTypeRecord, input: { locationId?: string; locationInput?: string }, reading: PhoneReading): { event: EventTypeRecord; issue?: undefined } | { event?: undefined; issue: FieldIssue } {
  const options = offeredLocations(event);
  const selected = input.locationId ? options.find(location => location.id === input.locationId) : options.length === 1 ? options[0] : undefined;
  if (!selected) return { issue: { field: "locationId", message: `Meeting location: choose one of: ${options.map(location => location.label).join(", ")}.` } };
  if (locationIssue(selected)) return { issue: { field: "locationId", message: "Meeting location: the host has not finished setting this location up. Choose another one or contact the host." } };
  let value = selected.value.trim();
  if (selected.type === "invitee_phone") {
    const phone = normalizePhoneNumber(input.locationInput ?? "", reading);
    if (!phone) return { issue: { field: "locationInput", message: `${selected.prompt || inviteePhonePrompt}: ${phoneInstruction(reading)}` } };
    value = phone;
  } else if (selected.type === "ask_invitee") {
    value = input.locationInput?.trim() ?? "";
    if (!value || value.length > 1000) return { issue: { field: "locationInput", message: `${selected.prompt}: enter an answer of up to 1000 characters.` } };
  } else if (input.locationInput?.trim()) return { issue: { field: "locationInput", message: `Meeting location: leave the location answer out; ${selected.label} asks for none.` } };
  return { event: { ...event, locationType: selected.type, locationLabel: selected.label, locationValue: value } };
}

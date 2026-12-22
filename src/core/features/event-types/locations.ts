export const locationTypes = ["google_meet", "fixed_link", "phone", "invitee_phone", "in_person", "ask_invitee", "custom"] as const;
export type EventLocationType = typeof locationTypes[number];
export type EventLocationOption = { id: string; type: EventLocationType; label: string; value: string; prompt?: string };
export type PublicLocationOption = { key: string; label: string; input?: "phone" | "place"; prompt?: string };
type LocationSource = { locationType: EventLocationType; locationLabel: string; locationValue: string; locations?: EventLocationOption[] };
export const inviteePhonePrompt = "Phone number the host should call";

/** Older event records have a single primary location; their stable key survives edits. */
export function offeredLocations(event: LocationSource): EventLocationOption[] {
  return event.locations ?? [{ id: "default", type: event.locationType, label: event.locationLabel, value: event.locationValue }];
}
export function publicLocations(event: LocationSource): PublicLocationOption[] {
  return offeredLocations(event).map(({ id, type, label, prompt }) => ({ key: id, label,
    ...(type === "invitee_phone" ? { input: "phone" as const, prompt: prompt || inviteePhonePrompt } : {}),
    ...(type === "ask_invitee" ? { input: "place" as const, prompt } : {}),
  }));
}
export function locationIssue(location: EventLocationOption): string | undefined {
  if (!location.label.trim()) return "Give this location a public label.";
  if (location.type === "google_meet" || location.type === "invitee_phone") return undefined;
  if (location.type === "ask_invitee") return location.prompt?.trim() ? undefined : "Write the question invitees must answer for this location.";
  // Receipts, mail and calendars link only safe web URLs; any other fixed value is delivered as text.
  if (!location.value.trim()) return "This location needs its private value.";
  return undefined;
}

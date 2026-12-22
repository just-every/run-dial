import { issueBookingLink, privateLinkUrl } from "./offered-times";
import type { Context } from "hono";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import type { BookingLinkInput } from "./types";

/** Both operator and delegated offers go through the same availability checks and atomic hold. */
export async function createBookingLink(context: Context<AppEnvironment>, input: BookingLinkInput) {
  const services = context.get("services"), profile = await services.hostProfile.getProfile(await services.eventTypes.getEventType(input.eventTypeId));
  if (!profile) return apiError(context,409,"profile_required","Configure your host profile first.");
  const result = await issueBookingLink(services, input);
  if (result.kind === "slot_taken") return apiError(context,409,"slot_unavailable","An offered time was just taken. Refresh and choose again.");
  if (result.kind === "invalid_expiry") return apiError(context,400,"invalid_expiry","Choose a future expiry date.");
  if (result.kind === "not_found") return apiError(context,404,"event_not_available","Choose an available event type.");
  if (result.kind === "not_ready") return apiError(context,409,"event_not_ready",`This link is not ready: ${result.missing.join(", ")}.`,result.missing);
  const url = privateLinkUrl(context.get("runtime").APP_URL, profile.handle, result.slug, result.token);
  return context.json({ id: result.id, url },201);
}

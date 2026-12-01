import type { Context } from "hono";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import type { BookingLinkInput } from "./types";

/** Both operator and delegated offers go through the same availability checks and atomic hold. */
export async function createBookingLink(context: Context<AppEnvironment>, input: BookingLinkInput) {
  const services = context.get("services"), profile = await services.hostProfile.getProfile();
  if (!profile) return apiError(context,409,"profile_required","Configure your host profile first.");
  const slots=[];
  for (const start of input.offeredStarts ?? []) {
    const startAt=new Date(start).toISOString();
    const verified=await services.availability.verifyOperatorSelection(input.eventTypeId,startAt,{overrideNoticeAndHorizon:false});
    if (verified.kind!=="valid") return apiError(context,409,"slot_unavailable","An offered time is no longer available. Refresh and choose again.");
    slots.push({startAt,endAt:verified.slot.endAt,occupiedStartAt:new Date(Date.parse(startAt)-verified.event.beforeBufferMinutes*60000).toISOString(),occupiedEndAt:new Date(Date.parse(verified.slot.endAt)+verified.event.afterBufferMinutes*60000).toISOString()});
  }
  const result = await services.bookingLinks.create(input,input.offeredStarts ? slots : undefined);
  if (result.kind === "slot_taken") return apiError(context,409,"slot_unavailable","An offered time was just taken. Refresh and choose again.");
  if (result.kind === "invalid_expiry") return apiError(context,400,"invalid_expiry","Choose a future expiry date.");
  if (result.kind === "not_found") return apiError(context,404,"event_not_available","Choose an available event type.");
  if (result.kind === "not_ready") return apiError(context,409,"event_not_ready",`This link is not ready: ${result.missing.join(", ")}.`,result.missing);
  const url = new URL(`/book/${profile.handle}/${result.slug}`,context.get("runtime").APP_URL);
  url.searchParams.set("link",result.token);
  return context.json({ id: result.id, url: url.href },201);
}

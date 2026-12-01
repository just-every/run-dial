import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { validate } from "../../shared/validation";
import { apiError } from "../../shared/http";
import { bookingLinkUrl } from "./service";
import { createBookingLinkSchema } from "./types";
export const bookingLinkRoutes = new Hono<AppEnvironment>()
  .get("/api/app/booking-links", async context => context.json(await context.get("services").bookingLinks.list()))
  .post("/api/app/booking-links", validate("json", createBookingLinkSchema), async context => {
    const services = context.get("services"), input = context.req.valid("json"), slots = [];
    const event = await services.eventTypes.getEventType(input.eventTypeId);
    if (!event) return apiError(context,404,"event_not_available","Choose an available event type.");
    const profile = await services.hostProfile.getForHost(event);
    if (!profile) return apiError(context,409,"profile_required","Configure the event’s host profile first.");
    if (input.followUpEmail) {
      if (context.get("runtime").MAIL_PROVIDER === "none") return apiError(context,409,"offer_mail_disabled","Configure a mail sender before emailing offers.");
      if (await services.publicAbuse.isBlocked(input.followUpEmail)) return apiError(context,409,"recipient_blocked","This address cannot receive offered times.");
    }
    for (const start of input.offeredStarts ?? []) {
      const startAt=new Date(start).toISOString();
      const verified=await services.availability.verifyOperatorSelection(input.eventTypeId,startAt,{overrideNoticeAndHorizon:false});
      if (verified.kind!=="valid") return apiError(context,409,"slot_unavailable","An offered time is no longer available. Refresh and choose again.");
      slots.push({startAt,endAt:verified.slot.endAt,occupiedStartAt:new Date(Date.parse(startAt)-verified.event.beforeBufferMinutes*60000).toISOString(),occupiedEndAt:new Date(Date.parse(verified.slot.endAt)+verified.event.afterBufferMinutes*60000).toISOString()});
    }
    const result = await services.bookingLinks.create(input, input.offeredStarts ? slots : undefined, {
      appUrl: context.get("runtime").APP_URL, profile, host: context.get("session"),
    });
    if (result.kind === "offer_unavailable") return apiError(context,409,"offer_unavailable","The host or recipient is no longer available for this offer.");
    if (result.kind === "slot_taken") return apiError(context,409,"slot_unavailable","An offered time was just taken. Refresh and choose again.");
    if (result.kind === "invalid_expiry") return apiError(context,400,"invalid_expiry","Choose a future expiry date.");
    if (result.kind === "not_found") return apiError(context,404,"event_not_available","Choose an available event type.");
    if (result.kind === "not_ready") return apiError(context,409,"event_not_ready",`This link is not ready: ${result.missing.join(", ")}.`,result.missing);
    const url = bookingLinkUrl(context.get("runtime").APP_URL, profile.handle, result.slug, result.token);
    return context.json({ id: result.id, url },201);
  })
  .post("/api/app/booking-links/:id/revoke", validate("param",z.object({id:z.string().regex(/^[0-9A-Z]{26}$/)})),async context => {
    const result = await context.get("services").bookingLinks.revoke(context.req.valid("param").id);
    return result ? context.json({revoked:true}) : apiError(context,404,"link_not_found","This link is not available.");
  });

import { createBookingLink } from "./create-link";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { validate } from "../../shared/validation";
import { apiError } from "../../shared/http";
import { createBookingLinkSchema, recoverOfferSchema } from "./types";
export const bookingLinkRoutes = new Hono<AppEnvironment>()
  .get("/api/app/booking-links", async context => context.json(await context.get("services").bookingLinks.list()))
  .post("/api/app/booking-links", validate("json", createBookingLinkSchema), context => createBookingLink(context, context.req.valid("json")))
  .post("/api/app/booking-links/recover-offer", validate("json", recoverOfferSchema), async context => {
    context.set("inertMutation", true);
    context.header("Cache-Control", "private, no-store");
    const result = await context.get("services").bookingLinks.recoverOffer(context.get("session"), context.req.valid("json"));
    return result ? context.json(result) : apiError(context, 404, "offer_not_found", "No unique offer was found.");
  })
  .post("/api/app/booking-links/:id/revoke", validate("param",z.object({id:z.string().regex(/^[0-9A-Z]{26}$/)})),async context => {
    const result = await context.get("services").bookingLinks.revoke(context.req.valid("param").id);
    return result ? context.json({revoked:true}) : apiError(context,404,"link_not_found","This link is not available.");
  });

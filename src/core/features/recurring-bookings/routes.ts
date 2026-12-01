import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { recurringConfirmationSchema, recurringEventSchema, recurringPreviewSchema, seriesCancelSchema } from "./input";
import { previewWeeklySeries } from "./preview";

type PreviewError = Exclude<Awaited<ReturnType<typeof previewWeeklySeries>>["kind"], "preview">;
const bookingPath = "/api/public/book/:handle/:slug";
const managePath = "/api/public/manage/:token/series/cancel";

export const recurringBookingRoutes = new Hono<AppEnvironment>()
  .use(`${bookingPath}/recurring-preview`, privateResponse)
  .use(`${bookingPath}/recurring-confirm`, privateResponse)
  .use(managePath, privateResponse)
  .get(`${bookingPath}/recurring-preview`, validate("param", recurringEventSchema), validate("query", recurringPreviewSchema), async context => {
    const { handle, slug } = context.req.valid("param");
    const result = await previewWeeklySeries(context.get("apiDatabase"), context.get("services"), handle, slug, context.req.valid("query"));
    return result.kind === "preview" ? context.json({ occurrences: result.occurrences }) : previewError(context, result.kind);
  })
  .post(`${bookingPath}/recurring-confirm`, validate("param", recurringEventSchema), validate("json", recurringConfirmationSchema), async context => {
    const { handle, slug } = context.req.valid("param");
    const input = context.req.valid("json");
    const services = context.get("services");
    const result = await services.bookings.confirmWeekly({ ...input, handle, slug },
      now => previewWeeklySeries(context.get("apiDatabase"), services, handle, slug, input, now));
    switch (result.kind) {
      case "created": return context.json(result.booking, 201);
      case "replayed": return context.json(result.booking);
      case "invalid_nonce": return apiError(context, 404, "booking_nonce_not_found", "This booking selection is not valid.");
      case "expired_nonce": return apiError(context, 410, "booking_nonce_expired", "This booking selection has expired. Choose a new time.");
      case "invalid_routing_handoff": return apiError(context, 400, "invalid_routing_handoff", "Open the routing form again to book this event.");
      case "invalid_answers": return apiError(context, 400, "invalid_answers", "Review the required booking details.");
      case "payload_mismatch": return apiError(context, 409, "booking_replay_mismatch", "This booking selection was already used with different details.");
      case "slot_taken": return apiError(context, 409, "series_times_changed", "One or more times changed. Check the weeks again before confirming.");
      case "blocked": return apiError(context, 409, "booking_unavailable", "This booking cannot be confirmed. Contact the host directly.");
      default: return previewError(context, result.kind);
    }
  })
  .post(managePath, validate("param", z.object({ token: z.string().min(1).max(512) })), validate("json", seriesCancelSchema), async context => {
    const { position, scope } = context.req.valid("json");
    const result = await context.get("services").bookings.cancelWeekly(context.req.valid("param").token, position, scope);
    if (result.kind === "found") return context.json(result.booking);
    if (result.kind === "expired") return apiError(context, 410, "manage_token_expired", "This management link has expired.");
    if (result.kind === "policy_blocked") return apiError(context, 409, "cancellation_window_closed", "At least one occurrence can no longer be cancelled online.");
    return apiError(context, 404, "manage_token_not_found", "This management link or occurrence is not valid.");
  });

function privateResponse(context: Context<AppEnvironment>, next: () => Promise<void>) {
  context.header("Cache-Control", "private, no-store");
  context.header("Referrer-Policy", "no-referrer");
  return next();
}

function previewError(context: Context<AppEnvironment>, kind: PreviewError) {
  switch (kind) {
    case "not_found": return apiError(context, 404, "event_not_available", "This event type is not publicly available.");
    case "unsupported": return apiError(context, 409, "recurring_preview_unsupported", "Weekly series support ordinary free single-host events with one fixed duration and location, without calendars, approval, guests or group seats.");
    case "invalid_time": return apiError(context, 400, "invalid_weekly_time", "Every proposed week must have a real local time.");
    case "unavailable": return apiError(context, 503, "availability_unavailable", "Availability is temporarily unavailable. Try the preview again.");
  }
}

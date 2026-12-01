import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { unavailable } from "./invitation-routes";
import { availabilityQuerySchema, cancelSchema, invalidDuration, manageRescheduleSchema, rescheduleResult, selectionResult, selectionSchema } from "./routes";

const tokenSchema = z.object({ token: z.string().min(1).max(512) });
const actionSchema = tokenSchema.extend({ action: z.enum(["reschedule", "cancel"]) });

export const invitationActionRoutes = new Hono<AppEnvironment>()
  .use("/api/public/manage/calendar/*", async (context, next) => {
    context.header("Cache-Control", "no-store");
    context.header("Referrer-Policy", "no-referrer");
    await next();
  })
  .get("/api/public/manage/calendar/:action/:token", validate("param", actionSchema), async context => {
    const { action, token } = context.req.valid("param");
    const result = await context.get("services").bookings.getInvitationChange(action, token);
    return result.kind === "found" ? context.json(result.details) : unavailable(context, result.kind);
  })
  .get("/api/public/manage/calendar/reschedule/:token/availability", validate("param", tokenSchema), validate("query", availabilityQuerySchema.strict()), async context => {
    const { token } = context.req.valid("param");
    const { week, inviteeTimezone, durationMinutes } = context.req.valid("query");
    const result = await context.get("services").bookings.getRescheduleAvailability(token, week, inviteeTimezone, durationMinutes, "invitation");
    if (result.kind === "found") return context.json(result.availability);
    if (result.kind === "invalid_duration") return invalidDuration(context);
    if (result.kind === "policy_blocked") return apiError(context, 409, result.reason ?? "reschedule_window_closed", "This booking can no longer be rescheduled online.");
    return unavailable(context, result.kind);
  })
  .post("/api/public/manage/calendar/reschedule/:token/selection", validate("param", tokenSchema), validate("json", selectionSchema.omit({ link: true }).strict()), async context => {
    const { token } = context.req.valid("param");
    const { startAt, inviteeTimezone, durationMinutes } = context.req.valid("json");
    const result = await context.get("services").bookings.issueRescheduleSelection(token, startAt, inviteeTimezone, durationMinutes, "invitation");
    return result.kind === "expired" || result.kind === "not_found" ? unavailable(context, result.kind) : selectionResult(context, result);
  })
  .post("/api/public/manage/calendar/reschedule/:token", validate("param", tokenSchema), validate("json", manageRescheduleSchema.omit({ link: true }).strict()), async context => {
    const { token } = context.req.valid("param");
    const body = context.req.valid("json");
    const result = await context.get("services").bookings.rescheduleByInvitation({ ...body, token, nonce: body.nonce ?? "" });
    return result.kind === "expired" || result.kind === "not_found" ? unavailable(context, result.kind) : rescheduleResult(context, result);
  })
  .post("/api/public/manage/calendar/cancel/:token", validate("param", tokenSchema), validate("json", cancelSchema.strict()), async context => {
    const result = await context.get("services").bookings.cancelByInvitation(context.req.valid("param").token, context.req.valid("json").reason);
    if (result.kind === "cancelled") return context.json({ cancelled: true });
    if (result.kind === "policy_blocked") return apiError(context, 409, result.reason ?? "cancellation_window_closed", "This booking can no longer be cancelled online.");
    return unavailable(context, result.kind);
  })
  .get("/manage/calendar/:action/:token", validate("param", actionSchema), async context => {
    const { action, token } = context.req.valid("param");
    const result = await context.get("services").bookings.getInvitationChange(action, token);
    return context.get("services").spaSurface.serve(context.req.raw, result.kind === "found" ? 200 : result.kind === "expired" ? 410 : 404, { blockFraming: true });
  });

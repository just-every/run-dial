import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { reportCadences } from "./schedule-types";

const createSchedule = z.object({
  cadence: z.enum(reportCadences),
  eventTypeId: z.string().length(26).optional(),
  recipientIds: z.array(z.string().min(1).max(128)).min(1).max(300)
    .refine(ids => new Set(ids).size === ids.length, "Select each recipient once."),
}).strict();
const scheduleId = z.object({ id: z.string().length(26) });

/** The native app session middleware enforces the owner role on these routes. */
export const reportScheduleRoutes = new Hono<AppEnvironment>()
  .get("/api/app/reports/schedules", async context => {
    return context.json(await context.get("services").reportSchedules.list());
  })
  .post("/api/app/reports/schedules", validate("json", createSchedule), async context => {
    const result = await context.get("services").reportSchedules.create(context.get("session").id, context.req.valid("json"));
    if (result.kind === "host_profile_required") return apiError(context, 409, result.kind, "Set up the host profile before scheduling reports.");
    if (result.kind === "invalid_schedule") return apiError(context, 400, result.kind, "Choose an existing event type or all event types, and active workspace recipients.");
    return context.json({ id: result.id }, 201);
  })
  .post("/api/app/reports/schedules/:id/disable", validate("param", scheduleId), async context => {
    context.set("inertMutation", true);
    const disabled = await context.get("services").reportSchedules.disable(context.req.valid("param").id);
    return disabled ? context.body(null, 204) : apiError(context, 404, "report_schedule_not_found", "This report schedule does not exist.");
  });

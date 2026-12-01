import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { nowIso } from "../../shared/ids";
import { validate } from "../../shared/validation";
import { previewCustomReminder } from "./custom-reminder-preview";
import { customReminderInput } from "../../shared/custom-reminder";

const id = z.object({ id: z.string().length(26) });
const door = "/api/app/event-types/:id/custom-reminder";

export const customReminderRoutes = new Hono<AppEnvironment>()
  .get(door, validate("param", id), async context => {
    context.header("Cache-Control", "private, no-store");
    const eventId = context.req.valid("param").id;
    const repository = context.get("services").customReminders;
    if (!await repository.eventExists(eventId)) return apiError(context, 404, "event_not_found", "The event type does not exist.");
    return context.json(await repository.read(eventId));
  })
  .put(door, validate("param", id), validate("json", customReminderInput), async context => {
    context.header("Cache-Control", "private, no-store");
    const eventId = context.req.valid("param").id;
    const repository = context.get("services").customReminders;
    if (!await repository.save(eventId, context.get("session").id, context.req.valid("json"), nowIso())) {
      return apiError(context, 404, "event_not_found", "The event type does not exist.");
    }
    return context.json(await repository.read(eventId));
  })
  .post(`${door}/preview`, validate("param", id), validate("json", customReminderInput), async context => {
    context.header("Cache-Control", "private, no-store");
    context.set("inertMutation", true);
    const preview = await previewCustomReminder(context.get("services"),
      context.req.valid("param").id, context.req.valid("json"));
    return preview ? context.json(preview) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  });

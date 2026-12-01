import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { nowIso } from "../../shared/ids";
import { validate } from "../../shared/validation";
import { NoShowRebookingRepository } from "./no-show-repository";

const eventId = z.object({ id: z.string().length(26) });
const setting = z.object({ enabled: z.boolean() }).strict();
const path = "/api/app/event-types/:id/no-show-rebooking";

export const noShowRebookingRoutes = new Hono<AppEnvironment>()
  .get(path, validate("param", eventId), async context => {
    const result = await new NoShowRebookingRepository(context.get("apiDatabase")).read(context.req.valid("param").id);
    return result ? context.json(result) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  })
  .put(path, validate("param", eventId), validate("json", setting), async context => {
    const result = await new NoShowRebookingRepository(context.get("apiDatabase")).save(
      context.req.valid("param").id, context.get("session").id, context.req.valid("json").enabled, nowIso(),
    );
    return result ? context.json(result) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  });

import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { readFollowUp, saveFollowUp } from "./follow-up-repository";
import { followUpSettings } from "../../shared/follow-up-settings";

const path = "/api/app/event-types/:id/follow-up";
const events = z.object({ id: z.string().length(26) });

export const followUpRoutes = new Hono<AppEnvironment>()
  .get(path, validate("param", events), async context => {
    const settings = await readFollowUp(context.get("apiDatabase"), context.req.valid("param").id);
    return settings ? context.json(settings) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  })
  .put(path, validate("param", events), validate("json", followUpSettings), async context => {
    const settings = await saveFollowUp(context.get("apiDatabase"), context.req.valid("param").id, context.get("session").id, context.req.valid("json"));
    return settings ? context.json(settings) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  });

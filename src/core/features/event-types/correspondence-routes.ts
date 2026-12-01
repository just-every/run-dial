import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { nowIso } from "../../shared/ids";
import { validate } from "../../shared/validation";
import { correspondenceConfigSchema, requestRoutingSchema } from "../../shared/correspondence";
const id = z.object({ id: z.string().length(26) });
const body = z.object({ inviteeConfirmationEnabled: z.boolean().default(true), invitationManageLinkEnabled: z.boolean().default(true), requestRouting: requestRoutingSchema.optional(), templates: correspondenceConfigSchema().shape.templates }).strict();
export const correspondenceRoutes = new Hono<AppEnvironment>()
  .get("/api/app/event-types/:id/correspondence", validate("param", id), async context => {
    const config = await context.get("services").correspondence.read(context.req.valid("param").id);
    return config ? context.json(config) : apiError(context, 404, "event_not_found", "The event type does not exist.");
  })
  .put("/api/app/event-types/:id/correspondence", validate("param", id), validate("json", body), async context => {
    const repository = context.get("services").correspondence, eventId = context.req.valid("param").id;
    const candidate = await repository.parse(eventId, context.req.valid("json"));
    if (!candidate) return apiError(context, 404, "event_not_found", "The event type does not exist.");
    const { result: parsed, revision } = candidate;
    if (!parsed.success) return apiError(context, 400, "invalid_template", parsed.error.issues.map(issue => issue.message).join(" "), parsed.error.issues.map(issue => issue.path.join(".")));
    if (parsed.data.requestRouting && (await repository.unknownOperators(parsed.data.requestRouting.operatorIds)).length) return apiError(context, 400, "request_recipient_unknown", "Request email can go only to people who currently have access.", ["requestRouting.operatorIds"]);
    if (!await repository.save(eventId, parsed.data, nowIso(), revision)) return apiError(context, 409, "event_configuration_changed", "The event changed while saving. Reload and try again.");
    return context.json(parsed.data);
  });

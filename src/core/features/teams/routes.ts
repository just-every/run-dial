import { roundRobinConfigMessage } from "./round-robin-repository";
import { roundRobinSchema } from "./round-robin-settings";
import { Hono, type Context } from "hono";
import { managedTemplateFields } from "../../shared/managed-template-fields";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { validTeamHandle } from "./handle";

const recordId = z.string().regex(/^[0-9A-Z]{26}$/);
const personalEventSlug = /^[a-z0-9-]{1,80}$/;
const inputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  handle: z.string().refine(validTeamHandle).nullable(),
  eventTypeIds: z.array(recordId).max(50),
}).strict();

const eventParam = z.object({ id: z.string().regex(/^[0-9A-Z]{26}$/) });
const distinct = <T>(values: T[]) => new Set(values).size === values.length;
const distribution = z.object({
  operatorIds: z.array(z.string().min(1).max(128)).min(1).max(300).refine(distinct),
  lockedFields: z.array(z.enum(managedTemplateFields)).min(1).refine(distinct),
}).strict();

export const teamRoutes = new Hono<AppEnvironment>()
 .get("/api/app/teams/templates/:id", validate("param", eventParam), async context => {
  const { id } = context.req.valid("param");
  const services = context.get("services");
  if (!await services.eventTypes.getEventType(id)) return apiError(context,404,"event_not_found","Choose an existing event type.");
  return context.json(await services.managedTemplates.settings(id));
 })
 .post("/api/app/teams/templates/:id", validate("param", eventParam), validate("json", distribution), async context => {
  const { id } = context.req.valid("param");
  const { operatorIds, lockedFields } = context.req.valid("json");
  const result = await context.get("services").managedTemplates.distribute(id, operatorIds, lockedFields);
  if (result.kind === "distributed") return context.json(result, 201);
  if (result.kind === "event_not_found") return apiError(context,404,result.kind,"Choose an existing event type.");
  if (result.kind === "managed_copy") return apiError(context,409,result.kind,"Distribute from the source event type.");
  return apiError(context,409,result.kind,"Use the lock settings already distributed with this template.");
 })
 .put("/api/app/event-types/:id/round-robin", validate("param", z.object({ id: z.string().length(26) })), validate("json", z.object({ settings: roundRobinSchema.nullable() }).strict()), async context => {
  const services = context.get("services");
  const { id } = context.req.valid("param");
  if (!await services.eventTypes.getEventType(id)) return apiError(context, 404, "event_not_found", "The event type does not exist.");
  const { settings } = context.req.valid("json");
  if (!await services.roundRobin.save(id, settings)) return apiError(context, 409, "round_robin_configuration", roundRobinConfigMessage);
  return context.json({ settings });
 })
  .get("/api/app/teams", async context => {
    const { hostProfile, teams } = context.get("services");
    const profile = await hostProfile.getProfile();
    return context.json({ teams: profile ? await teams.list(profile.id) : [] });
  })
  .post("/api/app/teams", validate("json", inputSchema.extend({ handle: inputSchema.shape.handle.optional() })), context => {
    const input = context.req.valid("json");
    return saveTeam(context, { ...input, handle: input.handle ?? null });
  })
  .put("/api/app/teams/:id", validate("param", z.object({ id: recordId })), validate("json", inputSchema), context =>
    saveTeam(context, context.req.valid("json"), context.req.valid("param").id))
  .get("/api/public/teams/:handle", async context => {
    const handle = context.req.param("handle");
    const page = validTeamHandle(handle) ? await context.get("services").teamPages.read(handle) : undefined;
    context.header("Cache-Control", "no-store");
    return page ? context.json(page) : apiError(context, 404, "team_not_found", "This team booking page is unavailable.");
  })
  .get("/book/team/:handle", async (context, next) => {
    const handle = context.req.param("handle");
    const { hostProfile, spaSurface, teamPages } = context.get("services");
    if (validTeamHandle(handle) && await teamPages.exists(handle)) {
      return spaSurface.serve(context.req.raw, 200, { blockFraming: true });
    }
    // A workspace using "team" as its personal handle retains its direct event routes.
    if (personalEventSlug.test(handle) && await hostProfile.getPublicProfile("team")) {
      await next();
      return;
    }
    return spaSurface.serve(context.req.raw, 404, { blockFraming: true });
  });

async function saveTeam(context: Context<AppEnvironment>, input: z.infer<typeof inputSchema>, id?: string) {
  const { hostProfile, teams } = context.get("services");
  const profile = await hostProfile.getProfile();
  if (!profile) return apiError(context, 409, "profile_required", "Configure your host profile first.");
  const eventTypeIds = [...new Set(input.eventTypeIds)];
  const missing = await teams.missingEvent(eventTypeIds);
  if (missing) return eventNotFound(context, missing);
  const data = { ...input, eventTypeIds };
  try {
    if (!id) return context.json(await teams.create(data, profile.id), 201);
    const updated = await teams.update(id, data, profile.id);
    return updated ? context.json(updated) : apiError(context, 404, "team_not_found", "This team does not exist.");
  } catch (error) {
    const message = String(error);
    if (message.includes("UNIQUE constraint failed: teams.handle")) {
      return apiError(context, 409, "team_handle_taken", "This team handle is already in use.");
    }
    if (message.includes("team_page_namespace_in_use")) {
      return apiError(context, 409, "team_page_namespace_in_use", 'Choose a personal booking handle other than "team" before creating a team booking page.');
    }
    if (message.includes("FOREIGN KEY constraint failed")) {
      const removed = await teams.missingEvent(eventTypeIds);
      if (removed) return eventNotFound(context, removed);
    }
    throw error;
  }
}

function eventNotFound(context: Context<AppEnvironment>, id: string) {
  return apiError(context, 400, "event_not_found", "Choose an existing event type.", [id]);
}

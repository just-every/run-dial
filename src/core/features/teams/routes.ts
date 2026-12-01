import { Hono } from "hono";
import { managedTemplateFields } from "../../shared/managed-template-fields";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";

const inputSchema = z.object({ name: z.string().trim().min(1).max(120), eventTypeIds: z.array(z.string().regex(/^[0-9A-Z]{26}$/)).max(50) }).strict();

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
  if (!await services.teams.eventExists(id)) return apiError(context,404,"event_not_found","Choose an existing event type.");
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
 .get("/api/app/teams", async context => {
  return context.json({teams:await context.get("services").teams.list()});
 })
 .post("/api/app/teams", validate("json",inputSchema), async context => {
  const profile = await context.get("services").hostProfile.getProfile();
  if (!profile) return apiError(context,409,"profile_required","Configure your host profile first.");
  const input = context.req.valid("json"), repository=context.get("services").teams;
  for (const eventId of new Set(input.eventTypeIds)) if (!await repository.eventExists(eventId)) return apiError(context,400,"event_not_found","Choose an existing event type.",[eventId]);
  return context.json(await repository.create(input,profile.id),201);
 });

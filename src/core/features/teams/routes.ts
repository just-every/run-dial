import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { collectiveEventInput, collectiveHostInput, teamRecordId } from "./collective-input";

const inputSchema = z.object({ name: z.string().trim().min(1).max(120), eventTypeIds: z.array(teamRecordId).max(50) }).strict();
const eventParams = z.object({ teamId: teamRecordId, eventId: teamRecordId });

export const teamRoutes = new Hono<AppEnvironment>()
  .get("/api/app/teams", async context => {
    return context.json({ teams: await context.get("services").teams.list() });
  })
  .post("/api/app/teams", validate("json", inputSchema), async context => {
    const profile = await context.get("services").hostProfile.getProfile();
    if (!profile) return apiError(context, 409, "profile_required", "Configure your host profile first.");
    const input = context.req.valid("json"), repository = context.get("services").teams;
    for (const eventId of new Set(input.eventTypeIds)) {
      if (!await repository.eventExists(eventId)) return apiError(context, 400, "event_not_found", "Choose an existing event type.", [eventId]);
    }
    return context.json(await repository.create(input, profile.id), 201);
  })
  .get("/api/app/teams/collective", async context => {
    const { collective } = context.get("services");
    const [hosts, events] = await Promise.all([collective.listHosts(), collective.listEvents()]);
    return context.json({ hosts, events });
  })
  .post("/api/app/teams/collective/hosts", validate("json", collectiveHostInput), async context => {
    return context.json(await context.get("services").collective.createHost(context.req.valid("json")), 201);
  })
  .put("/api/app/teams/collective/hosts/:hostId", validate("param", z.object({ hostId: teamRecordId })), validate("json", collectiveHostInput), async context => {
    const host = await context.get("services").collective.updateHost(context.req.valid("param").hostId, context.req.valid("json"));
    return host ? context.json(host) : apiError(context, 404, "host_not_found", "Choose a host in this workspace.");
  })
  .put("/api/app/teams/:teamId/collective/:eventId", validate("param", eventParams), validate("json", collectiveEventInput), async context => {
    const { teamId, eventId } = context.req.valid("param");
    const event = await context.get("services").collective.saveEvent(teamId, eventId, context.req.valid("json"));
    return event ? context.json(event) : apiError(context, 409, "collective_configuration_unavailable", "Choose an unused, free draft with direct booking and a calendar-free location, and select hosts from this workspace.");
  })
  .post("/api/app/teams/:teamId/collective/:eventId/publish", validate("param", eventParams), async context => {
    const { teamId, eventId } = context.req.valid("param");
    const { collective, eventTypes } = context.get("services");
    if ((await collective.getEvent(eventId))?.teamId !== teamId) return apiError(context, 404, "collective_event_not_found", "Choose a collective event for this team.");
    const result = await eventTypes.publishEventType(eventId);
    if (result.kind === "event_not_found") return apiError(context, 404, "event_not_found", "This event type no longer exists.");
    if (result.kind === "not_ready") return apiError(context, 409, "event_not_ready", "Complete the publication requirements for this event type.", result.readiness.missing);
    return context.json(result.eventType);
  });

import { Hono } from "hono";
import { z } from "zod";
import { recordIdPattern } from "../../app/record-id";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { nowIso } from "../../shared/ids";
import { validate } from "../../shared/validation";
import { instantSchema } from "../bookings";

const id = z.string().regex(new RegExp(`^${recordIdPattern}$`));
const pool = z.object({ poolId: id });
const host = pool.extend({ hostId: id });
const days = z.enum(["7", "30", "90"]).transform(value => Number(value) as 7 | 30 | 90);
const period = z.object({ days }).strict();
const drill = period.extend({
  asOf: instantSchema,
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();
const createPool = z.object({
  eventTypeId: id,
  hosts: z.array(z.object({ hostId: id, weight: z.number().int().min(1).max(100) }).strict()).min(2).max(300)
    .refine(members => new Set(members.map(member => member.hostId)).size === members.length, "Choose each host once."),
}).strict();
const assignment = z.object({ bookingId: id, hostId: id }).strict();
const reset = z.object({ previousResetId: id.nullable() }).strict();
const base = "/api/app/reports/round-robin";

export const fairnessRoutes = new Hono<AppEnvironment>()
  .use(`${base}/*`, async (context, next) => {
    context.header("Cache-Control", "private, no-store");
    await next();
  })
  .get(base, async context => context.json({ pools: await context.get("services").roundRobin.pools() }))
  .get(`${base}/options`, async context => context.json(await context.get("services").roundRobin.options()))
  .post(base, validate("json", createPool), async context => {
    const repository = context.get("services").roundRobin;
    const { eventTypeId, hosts } = context.req.valid("json");
    const options = await repository.options();
    if (!options.events.some(event => event.id === eventTypeId)) return apiError(context, 404, "event_not_found", "Choose a workspace event type.");
    const active = new Set(options.hosts.map(host => host.id));
    if (hosts.some(host => !active.has(host.hostId))) return apiError(context, 400, "host_not_found", "Choose active workspace hosts.");
    const result = await repository.createPool(eventTypeId, hosts);
    if (!result) return apiError(context, 409, "pool_not_created", "The event already has a pool or was removed. Refresh and try again.");
    context.set("inertMutation", true);
    return context.json(result, 201);
  })
  .get(`${base}/bookings/:bookingId`, validate("param", z.object({ bookingId: id })), async context => {
    const booking = await context.get("services").roundRobin.booking(context.req.valid("param").bookingId);
    if (!booking) return apiError(context, 404, "booking_not_found", "No round-robin assignment was recorded for this booking.");
    return context.json(booking);
  })
  .get(`${base}/:poolId`, validate("param", pool), validate("query", period), async context => {
    const report = await context.get("services").fairness.summary(context.req.valid("param").poolId, context.req.valid("query").days, nowIso());
    if (!report) return apiError(context, 404, "pool_not_found", "Choose a workspace round-robin pool.");
    return context.json(report);
  })
  .get(`${base}/:poolId/hosts/:hostId/bookings`, validate("param", host), validate("query", drill), async context => {
    const { poolId, hostId } = context.req.valid("param");
    const { days, asOf, offset, limit } = context.req.valid("query");
    if (asOf > nowIso()) return apiError(context, 400, "invalid_period", "Choose a report ending at or before now.");
    const bookings = await context.get("services").fairness.bookings(poolId, hostId, days, asOf, offset, limit);
    return context.json({ bookings });
  })
  .post(`${base}/:poolId/assignments`, validate("param", pool), validate("json", assignment), async context => {
    const { bookingId, hostId } = context.req.valid("json");
    const kind = await context.get("services").roundRobin.recordAssignment(context.req.valid("param").poolId, bookingId, hostId);
    if (kind === "not_found") return apiError(context, 404, kind, "Choose a booking and host in this pool.");
    if (kind === "assignment_conflict") return apiError(context, 409, kind, "This booking already has an assignment.");
    context.set("inertMutation", true);
    return context.json({ bookingId, hostId }, kind === "recorded" ? 201 : 200);
  })
  .post(`${base}/:poolId/reset`, validate("param", pool), validate("json", reset), async context => {
    const result = await context.get("services").roundRobin.reset(context.req.valid("param").poolId, context.get("session").id, context.req.valid("json").previousResetId);
    if (!result) return apiError(context, 409, "pool_reset_conflict", "The pool or its balancing window changed. Refresh the report and try again.");
    context.set("inertMutation", true);
    return context.json(result, 201);
  });

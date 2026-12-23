import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { apiError } from "../../shared/http";
import { validate } from "../../shared/validation";
import { SalesConnectionError } from "./connection";

const ownerOnly: MiddlewareHandler<AppEnvironment> = async (context, next) => {
  context.header("Cache-Control", "no-store");
  const session = await context.get("services").operators.auth.getSession(context.req.raw);
  if (session?.operator.role !== "owner") return apiError(context, 403, "role_forbidden", "Only a workspace owner can connect another tool.");
  await next();
};
export const salesConnectionRoutes = new Hono<AppEnvironment>()
  .use("/api/app/sales-connection", ownerOnly)
  .get("/api/app/sales-connection", async c => c.json(await c.get("services").sales.status()))
  .put("/api/app/sales-connection", validate("json", z.object({ connection: z.string().max(4096), recent: z.boolean() }).strict()), async c => {
    const input = c.req.valid("json");
    try { return c.json(await c.get("services").sales.connect(input.connection, input.recent)); }
    catch (error) {
      if (error instanceof SalesConnectionError) return apiError(c, 400, "sales_connection_refused", error.message);
      throw error;
    }
  })
  .delete("/api/app/sales-connection", async c => { await c.get("services").sales.disconnect(); return c.json({ connected: false }); });

import { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/context";
import { validate } from "../../shared/validation";
import { activityCsvPath, activityPath } from "./activity";
import { activityColumns, auditCsv, erasureColumns } from "./csv";
import { erasureAudit, workspaceActivity } from "./query";

const page = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
}).strict();

function csvDownload(body: ReadableStream<Uint8Array>, filename: string) {
  return new Response(body, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  } });
}

// HTTP and Settings' private loader independently require a native authorized session.
export const auditRoutes = new Hono<AppEnvironment>()
  .use("/api/app/audit/*", async (context, next) => {
    context.header("Cache-Control", "private, no-store");
    await next();
  })
  .get(activityPath, validate("query", page), async context => {
    const { limit, offset } = context.req.valid("query");
    const result = await workspaceActivity(context.get("apiDatabase")).page(limit, offset);
    context.header("X-Total-Count", String(result.total));
    return context.json(result.entries);
  })
  .get(activityCsvPath, context => csvDownload(
    auditCsv(activityColumns, workspaceActivity(context.get("apiDatabase")).all()), "dial-workspace-activity.csv",
  ))
  .get("/api/app/audit/erasures", validate("query", page), async context => {
    const { limit, offset } = context.req.valid("query");
    const result = await erasureAudit(context.get("apiDatabase")).page(limit, offset);
    context.header("X-Total-Count", String(result.total));
    return context.json(result.entries);
  })
  .get("/api/app/audit/erasures.csv", context => csvDownload(
    auditCsv(erasureColumns, erasureAudit(context.get("apiDatabase")).all()), "dial-erasure-audit.csv",
  ));

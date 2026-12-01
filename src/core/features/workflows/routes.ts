import { Hono } from "hono";
import { createId, nowIso } from "../../shared/ids";
import { activityAfterChange } from "../audit";
import { validate } from "../../shared/validation";
import { eventAllowed, idempotent, page, refusal, type ApiEnvironment } from "../public-api";
import { workflowInput,workflowPatch,workflowView,type WorkflowRule } from "./types";

const missing={error:{code:"not_found",message:"This workflow does not exist."}};
export const workflowRoutes=new Hono<ApiEnvironment>()
 .get("/api/v1/workflows",async c=>{
  const rows=(await c.get("apiDatabase").prepare("SELECT * FROM workflow_rules WHERE removed_at IS NULL ORDER BY id").all<WorkflowRule>()).results;
  const scoped=[];for(const row of rows)if(await eventAllowed(c,c.get("apiCredential"),row.event_type_id))scoped.push(workflowView(row));
  return page(c,scoped);
 })
 .get("/api/v1/workflows/:id",async c=>{
  const row=await c.get("apiDatabase").prepare("SELECT * FROM workflow_rules WHERE id=? AND removed_at IS NULL").bind(c.req.param("id")).first<WorkflowRule>();
  return row&&await eventAllowed(c,c.get("apiCredential"),row.event_type_id)?c.json(workflowView(row)):refusal(c,404,"not_found","This workflow does not exist.");
 })
 .post("/api/v1/workflows",validate("json",workflowInput),async c=>{
  const input=c.req.valid("json"),credential=c.get("apiCredential");
  if(!await c.get("services").eventTypes.getEventType(input.eventTypeId)||!await eventAllowed(c,credential,input.eventTypeId))return refusal(c,404,"not_found","This event type does not exist.");
  return idempotent(c,input,async()=>{
   const db = c.get("apiDatabase"), id = createId(), now = nowIso();
   const [created] = await db.batch<WorkflowRule>([
    db.prepare(`INSERT INTO workflow_rules(id,name,event_type_id,operator_id,enabled,enabled_at,subject,text,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING *`)
      .bind(id, input.name, input.eventTypeId, credential.operatorId, Number(input.enabled), input.enabled ? now : null, input.subject, input.text, now, now),
    activityAfterChange(db, { type: "api_credential", id: credential.id }, now, {
     action: "workflow_created", subjectKind: "workflow", subjectId: id,
    }),
   ]);
   return { status: 201, body: workflowView(created.results[0]) };
  });
 })
 .patch("/api/v1/workflows/:id", validate("json", workflowPatch), async c => {
  const db = c.get("apiDatabase"), credential = c.get("apiCredential");
  const id = c.req.param("id"), input = c.req.valid("json");
  const row = await db.prepare("SELECT event_type_id FROM workflow_rules WHERE id=?").bind(id).first<Pick<WorkflowRule, "event_type_id">>();
  if (!row || !await eventAllowed(c, credential, row.event_type_id)) return refusal(c, 404, "not_found", "This workflow does not exist.");
  return idempotent(c, input, async () => {
   const now = nowIso(), enabled = input.enabled === undefined ? null : Number(input.enabled);
   const [, , current] = await db.batch<WorkflowRule>([
    db.prepare(`UPDATE workflow_rules SET name=COALESCE(?1,name),subject=COALESCE(?2,subject),text=COALESCE(?3,text),
      enabled=COALESCE(?4,enabled),enabled_at=CASE WHEN ?4=0 THEN NULL WHEN ?4=1 AND enabled=0 THEN ?5 ELSE enabled_at END,
      version=version+1,updated_at=?5 WHERE id=?6 AND removed_at IS NULL
      AND (name IS NOT COALESCE(?1,name) OR subject IS NOT COALESCE(?2,subject)
        OR text IS NOT COALESCE(?3,text) OR enabled IS NOT COALESCE(?4,enabled))`)
      .bind(input.name ?? null, input.subject ?? null, input.text ?? null, enabled, now, id),
    activityAfterChange(db, { type: "api_credential", id: credential.id }, now, {
     action: "workflow_updated", subjectKind: "workflow", subjectId: id,
    }),
    db.prepare("SELECT * FROM workflow_rules WHERE id=? AND removed_at IS NULL").bind(id),
   ]);
   const rule = current.results[0];
   return rule ? { status: 200, body: workflowView(rule) } : { status: 404, body: missing };
  });
 })
 .delete("/api/v1/workflows/:id", async c => {
  const db = c.get("apiDatabase"), credential = c.get("apiCredential"), id = c.req.param("id");
  const row = await db.prepare("SELECT event_type_id FROM workflow_rules WHERE id=?").bind(id).first<Pick<WorkflowRule, "event_type_id">>();
  if (!row || !await eventAllowed(c, credential, row.event_type_id)) return refusal(c, 404, "not_found", "This workflow does not exist.");
  return idempotent(c, {}, async () => {
   const now = nowIso();
   await db.batch([
    db.prepare("UPDATE workflow_rules SET enabled=0,enabled_at=NULL,removed_at=?,version=version+1,updated_at=? WHERE id=? AND removed_at IS NULL")
      .bind(now, now, id),
    activityAfterChange(db, { type: "api_credential", id: credential.id }, now, {
     action: "workflow_removed", subjectKind: "workflow", subjectId: id,
    }),
   ]);
   return { status: 200, body: { id, removed: true } };
  });
 });

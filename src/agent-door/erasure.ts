import { erasedResult, type Tombstone } from "../../modules/agent-door/erasure.ts";

/** Called after Dial's native erasure admission, before native records
 * disappear. Audit policy evidence contains no tool arguments/results and stays
 * retained; payload custody and pending/replay authority do not survive erasure. */
export async function eraseAgentCustody(db: D1Database, subjects: readonly string[], tombstone: Tombstone) {
  const needles = [...new Set(subjects.flatMap(value => [value.toLowerCase(), encodeURIComponent(value).toLowerCase()]))].filter(Boolean);
  const matches = (value: string) => needles.some(needle => value.toLowerCase().includes(needle));
  const statements: D1PreparedStatement[] = [];
  const erasedApprovalDecisions = new Set<string>();
  const approvals = await db.prepare("SELECT id,saved,result FROM agent_door_approvals").all<{id: string; saved: string; result: string | null}>();
  for (const row of approvals.results) {
    if (!matches(row.saved) && !(row.result && matches(row.result))) continue;
    const { decision_id, tool, expires_at } = JSON.parse(row.saved);
    erasedApprovalDecisions.add(decision_id);
    // The erased view and decisions expose no marks. Base's private audit
    // projection still reads the opaque IDs of unrelated terminal approvers.
    // Strip names, rule refs, times and any operator matching the erased scope.
    statements.push(db.prepare(`UPDATE agent_door_approvals
      SET state=CASE WHEN state IN ('pending','executing') THEN 'expired' ELSE state END,
        saved=?,approvals=CASE WHEN state IN ('executed','refused','rejected') THEN (
          SELECT json_group_array(json_object('person',o.id))
          FROM json_each(approvals) AS mark
          JOIN oa_operators AS o ON o.id=json_extract(mark.value,'$.person')
          WHERE lower(o.email) NOT IN (SELECT value FROM json_each(?))
        ) ELSE '[]' END,result=?,version=version+1 WHERE id=?`)
      .bind(JSON.stringify({ tool, expires_at, tombstone }), JSON.stringify(needles),
        JSON.stringify(erasedResult(tombstone)), row.id));
    const suffix = `/agents/approvals/${row.id}`;
    statements.push(db.prepare("DELETE FROM agent_door_events WHERE substr(uri,-length(?))=?").bind(suffix, suffix));
  }
  const calls = await db.prepare("SELECT agent,key,decision_id,outcome FROM agent_door_calls").all<{agent: string; key: string; decision_id: string; outcome: string | null}>();
  for (const row of calls.results) {
    const approvalErased = erasedApprovalDecisions.has(row.decision_id);
    if (!approvalErased && !(row.outcome && matches(row.outcome))) continue;
    const previous = row.outcome ? JSON.parse(row.outcome) as {decision?: unknown} : null;
    const outcome = {outcome: "refused", code: "resource_erased", decision: approvalErased ? null : previous?.decision ?? null};
    statements.push(db.prepare("UPDATE agent_door_calls SET outcome=? WHERE agent=? AND key=?")
      .bind(JSON.stringify(outcome), row.agent, row.key));
  }
  const reviews = await db.prepare("SELECT id,saved FROM agent_door_reviews").all<{id: string; saved: string}>();
  for (const row of reviews.results) if (matches(row.saved)) {
    const saved = JSON.parse(row.saved) as Record<string, unknown>;
    delete saved.args; delete saved.arguments; delete saved.result; delete saved.undo;
    saved.summary = {items: ["Client content removed by native person erasure"]};
    statements.push(db.prepare("UPDATE agent_door_reviews SET state='reviewed',saved=? WHERE id=?")
      .bind(JSON.stringify(saved), row.id));
  }
  const audits = await db.prepare("SELECT id,row FROM agent_door_audit").all<{id: string; row: string}>();
  for (const row of audits.results) {
    const audit = JSON.parse(row.row) as {resource?: unknown};
    if (audit.resource && matches(JSON.stringify(audit.resource))) {
      audit.resource = null;
      statements.push(db.prepare("UPDATE agent_door_audit SET row=? WHERE id=?").bind(JSON.stringify(audit), row.id));
    }
  }
  const events = await db.prepare("SELECT id,event FROM agent_door_events").all<{id: string; event: string}>();
  for (const row of events.results) if (matches(row.event)) statements.push(db.prepare("DELETE FROM agent_door_events WHERE id=?").bind(row.id));
  if (statements.length) await db.batch(statements);
}

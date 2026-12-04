import type { Tombstone } from "../../modules/agent-door/erasure.ts";

/** Called under Dial's exclusive native erasure admission, before native records
 * disappear. Audit policy evidence contains no tool arguments/results and stays
 * retained; payload custody and pending/replay authority do not survive erasure. */
export async function eraseAgentCustody(db: D1Database, subjects: readonly string[], tombstone: Tombstone) {
  const needles = [...new Set(subjects.flatMap(value => [value.toLowerCase(), encodeURIComponent(value).toLowerCase()]))].filter(Boolean);
  const matches = (value: string) => needles.some(needle => value.toLowerCase().includes(needle));
  const statements: D1PreparedStatement[] = [];
  const calls = await db.prepare("SELECT agent,key,outcome FROM agent_door_calls WHERE outcome IS NOT NULL").all<{agent: string; key: string; outcome: string}>();
  for (const row of calls.results) if (matches(row.outcome)) {
    const previous = JSON.parse(row.outcome) as {decision?: unknown};
    statements.push(db.prepare("UPDATE agent_door_calls SET outcome=? WHERE agent=? AND key=?")
      .bind(JSON.stringify({outcome: "refused", code: "resource_erased", decision: previous.decision ?? null}), row.agent, row.key));
  }
  for (const table of ["agent_door_approvals", "agent_door_reviews"] as const) {
    const rows = await db.prepare(`SELECT id,saved${table === "agent_door_approvals" ? ",result" : ""} FROM ${table}`).all<{id: string; saved: string; result?: string | null}>();
    for (const row of rows.results) if (matches(row.saved) || row.result && matches(row.result)) {
      const saved = JSON.parse(row.saved) as {tool?: string; expires_at?: string; tombstone?: Tombstone};
      if (saved.tombstone) continue;
      const retired = {tool: saved.tool, expires_at: saved.expires_at, tombstone};
      statements.push(db.prepare(`UPDATE ${table} SET state=?,saved=? WHERE id=?`)
        .bind(table === "agent_door_approvals" ? "expired" : "reviewed", JSON.stringify(retired), row.id));
      if (table === "agent_door_approvals") statements.push(db.prepare("UPDATE agent_door_approvals SET result=NULL,approvals='[]',version=version+1 WHERE id=?").bind(row.id));
    }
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

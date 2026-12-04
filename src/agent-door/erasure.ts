import { erasedAuditRecord, type Tombstone } from "../../modules/agent-door/erasure.ts";
import type { AuditRow } from "../../modules/agent-door/audit.ts";
import type { ClassAndFacts, Principal } from "../../modules/agent-door/types.ts";

/** Retire work and refresh its relay membership in the same native custody batch. */
export async function eraseAgentCustody(db: D1Database, subjects: readonly string[], tombstone: Tombstone) {
  const needles = [...new Set(subjects.flatMap(value => [value.toLowerCase(), encodeURIComponent(value).toLowerCase()]))].filter(Boolean);
  const matches = (value: string) => needles.some(needle => value.toLowerCase().includes(needle));
  const statements: D1PreparedStatement[] = [];
  const decisions = new Set<string>(), approvals = new Set<string>(), reviews = new Set<string>();
  const calls = await db.prepare("SELECT agent,key,outcome FROM agent_door_calls WHERE outcome IS NOT NULL").all<{agent: string; key: string; outcome: string}>();
  for (const row of calls.results) if (matches(row.outcome)) {
    const previous = JSON.parse(row.outcome) as {decision?: unknown};
    statements.push(db.prepare("UPDATE agent_door_calls SET outcome=? WHERE agent=? AND key=?")
      .bind(JSON.stringify({outcome: "refused", code: "resource_erased", decision: previous.decision ?? null}), row.agent, row.key));
  }
  for (const table of ["agent_door_approvals", "agent_door_reviews"] as const) {
    const approval = table === "agent_door_approvals";
    const rows = await db.prepare(`SELECT id,state,saved${approval ? ",result" : ""} FROM ${table}`).all<{id: string; state: string; saved: string; result?: string | null}>();
    for (const row of rows.results) if (matches(row.saved) || row.result && matches(row.result)) {
      const saved = JSON.parse(row.saved) as {decision_id: string; tool: string; expires_at?: string; tombstone?: Tombstone; classes: ClassAndFacts[]; principal: Principal};
      if (saved.tombstone) continue;
      decisions.add(saved.decision_id);
      (approval ? approvals : reviews).add(row.id);
      if (approval) {
        const retired = {tool: saved.tool, expires_at: saved.expires_at, tombstone};
        statements.push(db.prepare("UPDATE agent_door_approvals SET state='expired',saved=?,result=NULL,approvals='[]',version=version+1 WHERE id=?")
          .bind(JSON.stringify(retired), row.id));
      } else {
        const retired = {tool: saved.tool, classes: saved.classes.map(item => item.class), outcome: "held", code: null,
          role: saved.principal.person.role, organisation_id: null,
          agent: {id: saved.principal.agent.id}, tombstone};
        statements.push(db.prepare("UPDATE agent_door_reviews SET state=?,saved=?,marked_by=NULL WHERE id=?")
          .bind(row.state === "undoing" ? "held" : "executed", JSON.stringify(retired), row.id));
      }
    }
  }
  const audits = await db.prepare("SELECT id,at,classes,row FROM agent_door_audit").all<{id: string; at: string; classes: string; row: string}>();
  for (const row of audits.results) {
    const audit = JSON.parse(row.row) as AuditRow;
    if (audit.tombstone) continue;
    if (decisions.has(row.id) || audit.approval && approvals.has(audit.approval.id) || audit.review && reviews.has(audit.review.id)) {
      // The audit update advances existing relay memberships after decision links
      // disappear from saved work. The tombstone carries no new Business authority.
      const erased = erasedAuditRecord(row, tombstone);
      statements.push(db.prepare("UPDATE agent_door_audit SET classes=?,row=?,evidence=NULL WHERE id=?")
        .bind(erased.classes, erased.row, row.id));
    } else if (audit.resource && matches(JSON.stringify(audit.resource))) {
      audit.resource = null;
      statements.push(db.prepare("UPDATE agent_door_audit SET row=? WHERE id=?").bind(JSON.stringify(audit), row.id));
    }
  }
  const events = await db.prepare("SELECT id,event FROM agent_door_events").all<{id: string; event: string}>();
  for (const row of events.results) if (matches(row.event)) statements.push(db.prepare("DELETE FROM agent_door_events WHERE id=?").bind(row.id));
  if (statements.length) await db.batch(statements);
}

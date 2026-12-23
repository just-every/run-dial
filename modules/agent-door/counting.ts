import { auditInsert, type AuditRow, type Evidence, type SqlGuard } from './audit.ts'
import { refused } from './answers.ts'
import { policyRefusal, policyState } from './policy-store.ts'
import { STANDING_WITHDRAWN } from './standing.ts'
import type { ClassAndFacts, Principal, Runtime, PolicyState } from './types.ts'

// Serialize only policy admission, never a native action or external request.
// A lost admission lease cannot commit a usage reservation. Reservations are
// visible before execution, so concurrent calls cannot both consume a cap.
export async function acquireDecision(rt: Runtime, id: string): Promise<false | 'acquired' | 'waited'> {
  // Bound contention by elapsed time and attempts, independently of the policy
  // clock. Only failed acquisition is retried; an acquired lease is never renewed.
  const deadline = Date.now() + 5000
  for (let attempt = 0; attempt < 64; attempt++) {
    if (attempt && Date.now() >= deadline) break
    const now = rt.now()
    const result = await rt.options.db.prepare(`INSERT INTO agent_door_state(id,decision_lock,decision_until) VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET decision_lock=excluded.decision_lock,decision_until=excluded.decision_until
      WHERE decision_lock IS NULL OR decision_until<=?`)
      .bind(id, now + 30000, now).run()
    if (result.meta.changes) return attempt ? 'waited' : 'acquired'
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise(resolve => setTimeout(resolve, Math.min(10 * 2 ** Math.min(attempt, 4), 100, remaining)))
  }
  return false
}
const releaseLock = (rt: Runtime, id: string, admitted = false) => rt.options.db.prepare(
  'UPDATE agent_door_state SET decision_lock=NULL,decision_until=NULL WHERE id=1 AND decision_lock=?'
  + (admitted ? ' AND EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=?)' : ''),
).bind(id, ...(admitted ? [id] : []))
export async function releaseDecision(rt: Runtime, id: string) {
  await releaseLock(rt, id).run()
}
export interface Claim { key: string; digest: string }
/** The evaluated policy and identity must still be current in the reservation transaction. */
function admissionGuard(rt: Runtime, row: AuditRow, principal: Principal, state: PolicyState, leased: boolean, claim?: Claim): SqlGuard {
  const now = rt.now()
  const paired = `json_extract(envelope,'$.business')=? AND json_extract(envelope,'$.seq')=?
    AND json_extract(envelope,'$.revision') IS ? AND json_extract(envelope,'$.paused')=0
    AND json_extract(envelope,'$.exp')*1000>?
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.consents') WHERE value=?)
    AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?)`
  return {
    sql: `EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0
      AND ${rt.options.trust ? paired : 'local_revision IS ?'}${leased ? ' AND decision_lock=? AND decision_until>?' : ''})
      AND EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
      ${claim ? 'AND NOT EXISTS(SELECT 1 FROM agent_door_calls WHERE agent=? AND key=?)' : ''}`,
    bindings: [...(rt.options.trust ? [state.business, state.seq, state.revision, now, principal.consent ?? null, principal.agent.id] : [state.revision]),
      ...(leased ? [row.id, now] : []), principal.agent.id, principal.person.id, ...(claim ? [principal.agent.id, claim.key] : [])],
  }
}
async function admissionFailure(rt: Runtime, row: AuditRow, principal: Principal, claim?: Claim): Promise<never> {
  const db = rt.options.db
  const state = await policyState(rt)
  if (principal.consent && state.revoked.consents.includes(principal.consent)) throw refused('consent_revoked')
  const agent = await db.prepare('SELECT sponsor,revoked FROM agent_door_agents WHERE id=?').bind(principal.agent.id).first<{ sponsor: string; revoked: number }>()
  if (!agent || agent.revoked || agent.sponsor !== principal.person.id || state.revoked.agents.includes(principal.agent.id)) throw refused('unauthenticated')
  const refusal = policyRefusal(rt, state, row.classes.map(item => item.class))
  if (refusal) throw refused(refusal.code, refusal.fields)
  const erased = await db.prepare("SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL").bind(row.operation_id, row.decision_id).first()
  if (erased) throw refused('subject_erased')
  if (claim) {
    const winner = await db.prepare('SELECT digest FROM agent_door_calls WHERE agent=? AND key=?')
      .bind(principal.agent.id, claim.key).first<{ digest: string }>()
    if (winner) throw refused(winner.digest === claim.digest ? 'call_in_progress' : 'idempotency_conflict')
  }
  throw refused('decision_busy')
}
/** The execution's audit, usage and idempotency ownership commit together. `standing` must still hold in that write, and
 * `granted` writes a lasting yes that begins with it. */
export async function startExecution(rt: Runtime, row: AuditRow, principal: Principal, classes: ClassAndFacts[], state: PolicyState, evidence: Evidence, leased: boolean, claim?: Claim, standing?: SqlGuard, granted?: D1PreparedStatement[]) {
  row.outcome = 'running'
  const audit = await auditInsert(rt, row, evidence, { sql: 'EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=?)', bindings: [row.id] })
  const guard = admissionGuard(rt, row, principal, state, leased, claim)
  const reserve = rt.options.db.prepare(`INSERT INTO agent_door_usage(decision_id,at,seed,specialist,agent,classes)
    SELECT ?,?,?,?,?,? WHERE ${guard.sql} AND NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id IN (?,?) AND json_extract(row,'$.tombstone') IS NOT NULL)${standing ? ` AND ${standing.sql}` : ''}`)
    .bind(row.id, rt.now(), rt.options.seed, principal.agent.specialist ?? null, principal.agent.id, JSON.stringify(classes),
      ...guard.bindings, row.operation_id, row.decision_id, ...standing?.bindings ?? [])
  const statements = [reserve, audit]
  if (claim) statements.push(callClaim(rt, row, principal, claim))
  if (granted) statements.push(...granted)
  if (leased) statements.push(releaseLock(rt, row.id, true))
  const result = await rt.options.db.batch(statements)
  if (!result[0]!.meta.changes) {
    if (standing && !await rt.options.db.prepare(`SELECT 1 WHERE ${standing.sql}`).bind(...standing.bindings).first()) throw refused(STANDING_WITHDRAWN)
    await admissionFailure(rt, row, principal, claim)
  }
}
function callClaim(rt: Runtime, row: AuditRow, principal: Principal, claim: Claim) {
  return rt.options.db.prepare(`INSERT INTO agent_door_calls(agent,key,digest,decision_id,created_at,state)
    SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM agent_door_audit WHERE id=? AND json_extract(row,'$.outcome')='running')`)
    .bind(principal.agent.id, claim.key, claim.digest, row.id, rt.now(), 'running', row.id)
}
export async function startPending(rt: Runtime, row: AuditRow, principal: Principal, state: PolicyState, evidence: Evidence, claim?: Claim) {
  row.outcome = 'running'
  const guard = admissionGuard(rt, row, principal, state, true, claim)
  const result = await rt.options.db.batch([await auditInsert(rt, row, evidence, guard), ...(claim ? [callClaim(rt, row, principal, claim)] : [])])
  if (!result[0]!.meta.changes) await admissionFailure(rt, row, principal, claim)
}
export async function removeUsage(rt: Runtime, id: string) {
  await rt.options.db.prepare('DELETE FROM agent_door_usage WHERE decision_id=?').bind(id).run()
}

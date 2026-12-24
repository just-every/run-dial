import { authorityGuard, unbound } from './saved-authority.ts'
import type { BusinessAuthority } from './credentials.ts'
import { retire } from './retired-refs.ts'
import { erasedResult } from './erasure.ts'
import type { Evidence } from './audit.ts'
import { recoverAudit } from './audit.ts'
import type { ClassAndFacts, CallResult, Person, PolicyState, Principal, Runtime, ToolContext, ApprovalDisplaySummary } from './types.ts'
import { appendEvents } from './events.ts'
import { error, json } from './errors.ts'
import { matchingRefs, preparedBy, businessRole } from './people.ts'
import { queueResponse, queueWindow } from './queue.ts'
import { executeApproval } from './approval-execution.ts'
import { dropFinishedPayloads, payloadDropped } from './held-payload.ts'
import { policyRefusal, policyState } from './policy-store.ts'
import { savedTool } from './resource-tool.ts'
import { BUSINESS_REQUEST_TOOL, businessRequest, type BusinessRequest } from './business-today.ts'
import { arrival, EFFECT_CHANGED, isYes, kindWords, yesEffect, type StandingKind, type Yes } from './standing.ts'

export interface SavedApproval {
  businessAuthority?: BusinessAuthority
  withdrawn?: string
  nativeCommitted?: number
  decision_id: string; revision: number | null; tool: string; /** Gone once the call can no longer run (held-payload.ts). */ args?: Record<string, unknown>; digest: string; key: string | null; claimKey?: string | null
  classes: ClassAndFacts[]; principal: Principal; approvers: string[]; expires_at: string; door: ToolContext['door']; evidence: Evidence
  result: CallResult; expected_revision?: string | number; summary: ApprovalDisplaySummary; summary_sha256: string
  declined?: Declined
  /** Set when the door held the first of a kind the tool declared, and not when company policy asked. */
  standing?: StandingKind
  /** Set when the Business can show it to its owner, who alone answers it. Kept after the answer: ids and digests only. */
  today?: BusinessRequest & { grant_expires: number }
}
/** Who declined, and why when they said so. The reason is that person's text: the agent that asked reads it with the refusal. */
export interface Declined { person: string; name: string; at: string; reason?: string }
export const DECLINE_REASON_LENGTH = 1000
interface ApprovalRecord { id: string; state: string; saved: string; approvals: string; result: string | null; version: number }
/** `yes` is kept for a first send: whether it was for that one only, or lasting. */
export interface ApprovalMark { ref: string; person: string; name: string; at: string; yes?: Yes }
export async function openApproval(rt: Runtime, saved: SavedApproval, state: PolicyState): Promise<CallResult> {
  const binding = saved.businessAuthority
  const erased = await rt.options.db.prepare("SELECT json_extract(row,'$.tombstone') AS tombstone FROM agent_door_audit WHERE id=?").bind(saved.decision_id).first<{ tombstone: string | null }>()
  if (erased?.tombstone) return erasedResult(JSON.parse(erased.tombstone))
  await dropFinishedPayloads(rt)
  const id = crypto.randomUUID(), requestState = crypto.randomUUID()
  const approval = { id, url: `${rt.options.origin}/agents/approvals/${id}`, expires_at: saved.expires_at }
  const today = await businessRequest(rt, id, saved, state)
  if (today) saved.today = { ...today, grant_expires: binding!.exp }
  saved.result = { ...saved.result, outcome: 'pending', approval, requestState, ...(today ? { business_request: { tool: BUSINESS_REQUEST_TOOL, arguments: today } } : {}) }
  const stored = await retire(rt.options.db, saved)
  // Only asking needs a live bearer. From here on the request has its own deadline.
  const guard = binding ? authorityGuard(rt, saved, state.seq, saved.revision, binding.exp * 1000) : { sql: '1', bindings: [] }
  const inserted = await rt.options.db.prepare(`INSERT INTO agent_door_approvals(id,state,saved) SELECT ?,?,${stored.sql}
    WHERE NOT EXISTS(SELECT 1 FROM agent_door_audit WHERE id=? AND json_extract(row,'$.tombstone') IS NOT NULL)
      AND ${guard.sql}`).bind(id, 'pending', stored.value, saved.decision_id, ...guard.bindings).run()
  if (!inserted.meta.changes) return { outcome: 'refused', decision: saved.result.decision, code: 'approval_authority_lost' }
  return saved.result
}
export function approvalState(state: string, expires: string, now: number) {
  if (now < Date.parse(expires)) return state
  return state === 'pending' ? 'expired' : state === 'executing' ? 'uncertain' : state
}
export async function approvalReplay(rt: Runtime, result: CallResult): Promise<CallResult> {
  if (!result.approval) return result
  const row = await rt.options.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(result.approval.id).first<ApprovalRecord>()
  if (!row) return { ...result, outcome: 'refused', code: 'approval_expired' }
  const saved: SavedApproval = JSON.parse(row.saved)
  if (row.result) {
    const completed: CallResult = JSON.parse(row.result)
    if (completed.execution_id) await recoverAudit(rt, completed.execution_id, completed)
    return completed
  }
  if (row.state === 'executing' || row.state === 'uncertain' || row.state === 'executed') {
    const state = approvalState(row.state, saved.expires_at, rt.now())
    return { ...result, outcome: 'refused', code: state === 'executing' ? 'approval_executing' : 'approval_uncertain' }
  }
  if (row.state === 'pending' && unbound(saved)) return { ...result, outcome: 'refused', code: 'approval_unbound' }
  if (row.state === 'rejected') return { ...result, outcome: 'refused', code: 'approval_rejected',
    ...(saved.declined?.reason ? { fields: { reason: saved.declined.reason } } : {}) }
  if (row.state === 'expired' || rt.now() >= Date.parse(saved.expires_at)) {
    await dropFinishedPayloads(rt)
    return { ...result, outcome: 'refused', code: 'approval_expired' }
  }
  return result
}
/** Results the tool named by a web address a person can open. Record URIs are for agents. */
function resultLinks(rt: Runtime, result: string | null): Array<{ url: string; name: string }> {
  const resources = result ? (JSON.parse(result) as CallResult).resources ?? [] : []
  return resources.filter(({ uri }) => /^https:\/\//i.test(uri) || uri.startsWith(rt.options.origin + '/')).map(({ uri, name }) => ({ url: uri, name }))
}
export function approvalView(rt: Runtime, row: ApprovalRecord) {
  const saved: SavedApproval = JSON.parse(row.saved)
  if ((saved as SavedApproval & { tombstone?: object }).tombstone) return { id: row.id, decision_id: '', revision: null, state: row.state, code: 'subject_erased',
    summary: {}, summary_sha256: '', tool: saved.tool, classes: [] as ClassAndFacts[], approvers: [] as string[], approvals: [],
    expires_at: saved.expires_at, prepared_by: { agent: { id: '', name: '' }, for: { id: '', name: '' }, label: '' }, rules: [] as Array<{ class: string; rule: string | null; do: string }> }
  const legacy = row.state === 'pending' && unbound(saved), stands = row.result ? (JSON.parse(row.result) as CallResult).receipt?.standing_approval as string | undefined : undefined
  return { id: row.id, decision_id: saved.decision_id, revision: saved.revision, state: legacy ? 'refused' : approvalState(row.state, saved.expires_at, rt.now()),
    code: legacy ? 'approval_unbound' : row.result ? JSON.parse(row.result).code ?? null : null, summary: saved.summary, summary_sha256: saved.summary_sha256,
    tool: saved.tool, classes: saved.classes, approvers: saved.approvers, approvals: JSON.parse(row.approvals), expires_at: saved.expires_at,
    ...(saved.declined ? { declined: saved.declined } : {}), ...(row.state === 'executed' ? { links: resultLinks(rt, row.result) } : {}),
    ...(saved.standing ? { standing: { surface: saved.standing.surface, words: kindWords(rt, saved.standing.surface) } } : {}), ...(stands ? { standing_approval: stands } : {}),
    prepared_by: preparedBy(saved.principal), rules: saved.result.decision?.classes.map(({ class: cls, rule, do: action }) => ({ class: cls, rule, do: action })) }
}
export const canReadApproval = async (rt: Runtime, person: Person, saved: SavedApproval) => (saved as any).tombstone ? !!businessRole(rt.options.people, person) : person.id === saved.principal.person.id || (await matchingRefs(rt, person, saved.principal.person.id, saved.approvers)).length > 0
export function approvalQueue(rt: Runtime, person: Person, after?: number) {
  return queueWindow(rt, person, 'approvals', after, async (viewer, row: ApprovalRecord) =>
    await canReadApproval(viewer, person, JSON.parse(row.saved)) ? approvalView(rt, row) : null)
}
/** SQL for the `saved` column of a declined request: its payload goes, and who declined it and why stays with it. */
async function declined(rt: Runtime, saved: SavedApproval, person: Person, reason = '') {
  const said = reason.trim(), mark: Declined = { person: person.id, name: person.name, at: new Date(rt.now()).toISOString(), ...(said ? { reason: said } : {}) }
  const [dropped, kept] = await Promise.all([payloadDropped(rt.options.db, saved.summary), retire(rt.options.db, mark)])
  return { sql: `json_set(${dropped.sql},'$.declined',json(${kept.sql}))`, values: [dropped.value, kept.value] }
}
export async function approvalDoor(rt: Runtime, request: Request, person: Person, id?: string, action?: string): Promise<Response> {
  if (!id) return queueResponse(request, 'approvals', after => approvalQueue(rt, person, after))
  const said = action === 'approve' ? await arrival(rt, id) : undefined
  const row = await rt.options.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(id).first<ApprovalRecord>()
  if (!row) return error('not_found', 404)
  const saved: SavedApproval = JSON.parse(row.saved)
  if (!await canReadApproval(rt, person, saved)) return error('forbidden', 403)
  if ((saved as any).tombstone && request.method !== 'GET') return error('subject_erased', 409)
  if (request.method === 'GET' && !action) {
    const approval = approvalView(rt, row)
    return json({ approval: saved.standing && approval.state === 'pending' ? { ...approval, ...await yesEffect(rt, saved, await policyState(rt), person) } : approval })
  }
  if (request.method !== 'POST' || !['approve', 'reject'].includes(action ?? '')) return error('method_not_allowed', 405)
  let body: { revision?: unknown; summary_sha256?: unknown; reason?: unknown; yes?: unknown }
  try { body = await request.json() } catch { return error('invalid_arguments') }
  // Without `yes`, as before it existed, an approval covers this one request.
  const yes = action === 'approve' ? body.yes ?? 'once' : 'once'
  if (!isYes(yes)) return error('invalid_arguments', 400, { field: 'yes', accepts: ['once', 'standing'] })
  if (action === 'reject' && body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > DECLINE_REASON_LENGTH))
    return error('invalid_arguments', 400, { field: 'reason', max_length: DECLINE_REASON_LENGTH })
  if (body.summary_sha256 !== saved.summary_sha256) return error('approval_summary_mismatch', 409)
  if (body.revision !== saved.revision) return error('revision_conflict', 409, { current_revision: saved.revision })
  if (row.state === 'expired' || row.state === 'pending' && (rt.now() >= Date.parse(saved.expires_at) || !saved.args)) {
    await rt.options.db.prepare("UPDATE agent_door_approvals SET state='expired' WHERE id=? AND state='pending'").bind(id).run()
    await dropFinishedPayloads(rt)
    return error('approval_expired', 409)
  }
  const approvals: ApprovalMark[] = JSON.parse(row.approvals)
  const refs = await matchingRefs(rt, person, saved.principal.person.id, saved.approvers)
  if (!refs.length) return error('forbidden', 403)
  if (row.state !== 'pending') return json({ approval: approvalView(rt, row) })
  if (unbound(saved)) {
    // Also close a hold left by an old Worker after the migration ran.
    await rt.options.db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_unbound')
      WHERE id=? AND state='pending' AND version=?`).bind(id, row.version).run()
    return json({ approval: approvalView(rt, row) })
  }
  const unsatisfied = refs.filter(ref => !approvals.some(mark => mark.ref === ref))
  if (!unsatisfied.length) return json({ approval: approvalView(rt, row) })
  if (action === 'approve') {
    // A late or missing policy envelope is no decision about this request: keep it waiting for the next one.
    const refusal = policyRefusal(rt, await policyState(rt), savedTool(rt, saved.tool, saved.args!)?.classes ?? [])
    if (refusal && refusal.code !== 'agents_paused') return error(refusal.code, 409, refusal.fields)
    if (yes === 'standing' && !saved.standing) return error(EFFECT_CHANGED, 409, { approval: approvalView(rt, row) })
  }
  const before = [...approvals]
  if (action === 'approve') approvals.push(...unsatisfied.map(ref => ({ ref, person: person.id, name: person.name, at: new Date(rt.now()).toISOString(), ...(saved.standing ? { yes } : {}) })))
  const complete = action === 'approve' && saved.approvers.every(ref => approvals.some(mark => mark.ref === ref))
  const nextState = action === 'reject' ? 'rejected' : complete ? 'executing' : 'pending'
  const stored = await retire(rt.options.db, approvals), closed = nextState === 'rejected' ? await declined(rt, saved, person, body.reason as string | undefined) : { sql: 'saved', values: [] }
  const changed = await rt.options.db.prepare(`UPDATE agent_door_approvals SET state=?,approvals=${stored.sql},saved=${closed.sql},version=version+1 WHERE id=? AND version=? AND state=?`)
    .bind(nextState, stored.value, ...closed.values, id, row.version, 'pending').run()
  if (!changed.meta.changes) return error('approval_conflict', 409)
  const final = complete ? await executeApproval(rt, id, saved, approvals, before, said!) : { state: nextState, code: undefined }
  if (complete && final.state === 'pending') return error(final.code!, 409, { approval: approvalView(rt, (await rt.options.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(id).first<ApprovalRecord>())!) })
  await appendEvents(rt, [{ type: 'approval.decided', uri: `${rt.options.origin}/agents/approvals/${id}`, actor: { kind: 'person', person: { id: person.id, name: person.name } }, data: { decision_id: saved.decision_id, classes: saved.classes, decision: 'approval', state: final.state, ...(saved.standing && action === 'approve' ? { yes } : {}), ...(final.code ? { code: final.code } : {}) } }], saved.decision_id)
  const current = (await rt.options.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(id).first<ApprovalRecord>())!
  return json({ approval: approvalView(rt, current) })
}

import { tokenRevocationSql } from '../agent-access-revocation/index.ts'
import { refused } from './answers.ts'
import type { SavedApproval } from './approvals.ts'
import type { SqlGuard } from './audit.ts'
import { businessRunning } from './business-state.ts'
import type { BusinessAuthority } from './credentials.ts'
import { policyRefusal, policyState } from './policy-store.ts'
import { narrowPrincipal, savedPrincipal } from './principal.ts'
import type { Principal, Runtime, ToolContext } from './types.ts'

// Seed adaptation. The seed's migration marks the unexpired holds it found, which
// an earlier door opened without recording the credential. No runtime path sets this.
declare module './approvals.ts' { interface SavedApproval { earlierDoor?: 1 } }
const earlierHold = (saved: SavedApproval) => saved.earlierDoor === 1 && saved.businessAuthority === undefined

export function businessHold(saved: SavedApproval) {
  return savedPrincipal(saved.principal, saved.door).source === 'business'
}

/** The original identity is never filled in from an approver or a polling credential. */
export function unbound(saved: SavedApproval) {
  if (!businessHold(saved)) return false
  if (earlierHold(saved)) return false
  const a = saved.businessAuthority
  return !a || ![a.issuer, a.origin, a.installation, a.business, a.subject, a.tokenId, saved.principal.consent]
    .every(id => typeof id === 'string' && id.trim()) || !Number.isFinite(a.exp)
}

/** Match the verified credential and the policy under which this call ran. The credential itself ends at `deadline`;
 * a held request passes its own, because the person can answer long after the bearer that asked has expired. */
function credentialGuard(rt: Runtime, a: BusinessAuthority, principal: Pick<Principal, 'consent' | 'agent' | 'person'>, seq: number | null,
  revision: number | null, deadline = a.exp * 1000): SqlGuard {
  const { trust, origin, people } = rt.options
  if (!principal.consent || !trust || a.issuer !== trust.issuer || a.origin !== origin ||
      a.origin !== trust.appOrigin || a.installation !== trust.installationId || !Number.isFinite(rt.now()))
    return { sql: '0', bindings: [] }
  const { agent, person, consent } = principal
  // D1 time closes a queueing delay after the Worker bound its own clock.
  const now = "max(?,unixepoch('subsec')*1000)"
  return {
    sql: `? > ${now} AND (${people.businessRunningSql ?? '1'})
      AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0
        AND json_extract(envelope,'$.iss')=? AND json_extract(envelope,'$.aud')=?
        AND json_extract(envelope,'$.business')=? AND json_extract(envelope,'$.sub')=?
        AND json_extract(envelope,'$.seq')=? AND json_extract(envelope,'$.revision') IS ?
        AND json_extract(envelope,'$.paused')=0 AND json_extract(envelope,'$.exp')*1000 > ${now}
        AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.consents') WHERE value=?)
        AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?))
      AND EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)
      AND NOT EXISTS(${tokenRevocationSql})`,
    bindings: [deadline, rt.now(),
      a.issuer, a.origin, a.business, a.installation, seq, revision, rt.now(), consent, agent.id,
      agent.id, person.id, a.issuer, a.origin, a.business, a.installation, a.tokenId, a.exp],
  }
}

/** Shared by insertion, pre-run checks and the first write in the native batch. `revision` is the policy in force now. */
export function authorityGuard(rt: Runtime, saved: SavedApproval, seq: number | null, revision: number | null, deadline = Date.parse(saved.expires_at)): SqlGuard {
  if (!saved.businessAuthority || unbound(saved)) return { sql: '0', bindings: [] }
  const guard = credentialGuard(rt, saved.businessAuthority, saved.principal, seq, revision, deadline)
  return {
    sql: `${guard.sql} AND (SELECT count(*) FROM sqlite_schema WHERE type='trigger'
      AND name IN ('agent_door_approval_withdrawn','agent_door_approval_retired','agent_door_approval_policy'))=3`,
    bindings: guard.bindings,
  }
}

/** An earlier hold keeps the checks it was opened under, bounded by its own deadline. */
function earlierGuard(rt: Runtime, saved: SavedApproval, seq: number | null): SqlGuard {
  const { agent, person, consent } = saved.principal
  return {
    sql: `? > max(?,unixepoch('subsec')*1000) AND (${rt.options.people.businessRunningSql ?? '1'})
      AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0
        AND json_extract(envelope,'$.seq')=? AND json_extract(envelope,'$.revision') IS ?
        AND json_extract(envelope,'$.paused')=0 AND json_extract(envelope,'$.exp')*1000 > max(?,unixepoch('subsec')*1000)
        AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.consents') WHERE value=?)
        AND NOT EXISTS(SELECT 1 FROM json_each(envelope,'$.revoked.agents') WHERE value=?))
      AND EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)`,
    bindings: [Date.parse(saved.expires_at), rt.now(), seq, saved.revision, rt.now(), consent ?? null, agent.id, agent.id, person.id],
  }
}

export interface ApprovalExecution {
  id: string; saved: SavedApproval; seq: number | null; revision: number | null; reread?: boolean; dispatched?: boolean; committed?: boolean
  readExecutionId?: string
  runner?: { id: string; audit: string; marks: string; recheck(): Promise<void> }
}

function executionGuard(rt: Runtime, execution: ApprovalExecution): SqlGuard {
  const { id, saved, seq, revision, reread } = execution
  const guard = earlierHold(saved) ? earlierGuard(rt, saved, seq) : authorityGuard(rt, saved, seq, revision)
  return {
    sql: `EXISTS(SELECT 1 FROM agent_door_approvals WHERE id=? AND state=?
      AND json_extract(saved,'$.decision_id')=? AND json_extract(saved,'$.businessAuthority') IS json(?)
      AND json_extract(saved,'$.withdrawn') IS NULL
      AND json_extract(saved,'$.nativeCommitted') IS NULL AND json_extract(saved,'$.tombstone') IS NULL)
      AND ${guard.sql}`,
    bindings: [id, reread ? 'executed' : 'executing', saved.decision_id, JSON.stringify(saved.businessAuthority) ?? null, ...guard.bindings],
  }
}

/** Without a recorded subject, an earlier hold still names its native sponsor. */
async function currentSponsor(rt: Runtime, a: BusinessAuthority | undefined, principal: Principal) {
  if (!await businessRunning(rt.options.people)) throw refused('sponsor_unavailable')
  const sponsor = a ? await rt.options.people.sponsor({ sub: a.subject }) : await rt.options.people.person(principal.person.id)
  if (!sponsor?.active || sponsor.id !== principal.person.id ||
      sponsor.email.trim().toLowerCase() !== principal.person.email.trim().toLowerCase()) throw refused('sponsor_unavailable')
  return sponsor
}

export async function checkApproval(rt: Runtime, execution: ApprovalExecution) {
  const { saved } = execution
  if (!businessHold(saved)) return
  if (unbound(saved)) throw refused('approval_unbound')
  await currentSponsor(rt, saved.businessAuthority, saved.principal)
  const guard = executionGuard(rt, execution)
  if (!await rt.options.db.prepare(`SELECT 1 WHERE ${guard.sql}`).bind(...guard.bindings).first()) throw refused('approval_authority_lost')
}

/** A read can outlive its admission. The person deciding a hold has no
 * polling credential. A later reread needs both in the same D1 snapshot. */
export async function checkRead(rt: Runtime, principal: Principal, revision: number | null, execution?: ApprovalExecution) {
  const held = execution && businessHold(execution.saved) ? execution : undefined
  const caller = rt.admission?.businessAuthority
  if (held && unbound(held.saved)) throw refused('approval_unbound')
  if (!caller && (!held || held.reread)) throw refused('unauthenticated')
  const sponsor = await currentSponsor(rt, caller ?? held!.saved.businessAuthority, principal)
  if (sponsor.role !== principal.person.role) throw refused('sponsor_unavailable')
  const current = await narrowPrincipal(rt, { ...principal, person: sponsor })
  const lost = principal.scopes.filter(scope => !current.scopes.includes(scope))
  if (lost.length) throw refused('insufficient_scope', { scope: lost.join(' ') })
  if (held && caller && caller.subject !== held.saved.businessAuthority?.subject)
    await currentSponsor(rt, held.saved.businessAuthority, held.saved.principal)
  // A polling failure alone leaves the original approval usable.
  const original = held && executionGuard(rt, held)
  // A reread runs as the principal that asked. The bearer that collects it carries a consent of its own.
  const consent = rt.admission?.consent ?? principal.consent
  const reader = caller && credentialGuard(rt, caller, { ...principal, consent }, rt.admission!.seq, revision)
  const valid = await rt.options.db.prepare(`SELECT (${original?.sql ?? '1'}) AS approved, (${reader?.sql ?? '1'}) AS admitted`)
    .bind(...original?.bindings ?? [], ...reader?.bindings ?? []).first<{ approved: number; admitted: number }>()
  if (!valid?.approved) throw refused('approval_authority_lost')
  if (!valid.admitted) {
    const state = await policyState(rt)
    if (consent && state.revoked.consents.includes(consent)) throw refused('consent_revoked')
    const denial = policyRefusal(rt, state, [])
    if (denial) throw refused(denial.code, denial.fields)
    throw refused('unauthenticated')
  }
}

/** SQLite aborts the entire D1 batch on an invalid JSON path (also used by erasure).
 * A zero-row effect must abort before any dependent statement can run. */
export function approvalBatch(rt: Runtime, execution: ApprovalExecution, stage?: { guard: SqlGuard; final: boolean }): NonNullable<ToolContext['approvalBatch']> {
  const { db, people } = rt.options
  return async (effect, dependents = []) => {
    if (!people.businessRunningSql) throw refused('approval_authority_lost')
    const guard = executionGuard(rt, execution)
    const where = stage ? `(${guard.sql}) AND (${stage.guard.sql})` : guard.sql
    const bindings = [...guard.bindings, ...stage?.guard.bindings ?? []]
    const check = (predicate: string, reason: string) => db.prepare(`SELECT CASE WHEN ${predicate} THEN 1 ELSE json_extract('[]','$[${reason}') END`)
    const admission = stage && !stage.final
      ? [check(where, 'approval_authority_lost').bind(...bindings)]
      : [db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.nativeCommitted',1)
          WHERE id=? AND ${where}`).bind(execution.id, ...bindings), check('changes()=1', 'approval_authority_lost')]
    try {
      const results = await db.batch([...admission, effect, check('changes()=1', 'approval_effect_conflict'), ...dependents])
      execution.committed = true
      return [results[admission.length]!, ...results.slice(admission.length + 2)]
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      if (message.includes('$[approval_authority_lost')) throw refused('approval_authority_lost')
      if (message.includes('$[approval_effect_conflict')) throw refused('conflict')
      throw cause
    }
  }
}

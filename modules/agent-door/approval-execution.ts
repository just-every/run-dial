import { checkApproval, type ApprovalExecution } from './saved-authority.ts'
import { payloadDropped, withoutPayload } from './held-payload.ts'
import { retire } from './retired-refs.ts'
import { captureFence, REPLAY_WINDOW_MS } from './erasure.ts'
import type { SavedApproval, ApprovalMark } from './approvals.ts'
import type { Person, Runtime } from './types.ts'
import { audit, newAudit, recordDecision, outcomeRow, usage, usageToday } from './audit.ts'
import { classify, context, livePrincipal, runTool, sameFacts, selfEscalation, summary, revoked, type Effect } from './execution.ts'
import { appendEvents } from './events.ts'
import { matchesRef, matchingRefs, preparedBy } from './people.ts'
import { acquireDecision, releaseDecision, startExecution } from './counting.ts'
import { decide } from './policy/decide.ts'
import { companyDecision, holdDecision, restrictDecision } from './company-policy.ts'
import { ToolRefusal } from './errors.ts'
import { refused } from './answers.ts'
import { canonical } from './policy/document.ts'
import { policyRefusal, policyState, setupUrl } from './policy-store.ts'
import { savedTool } from './resource-tool.ts'
import { nativeTarget } from './target.ts'
import { narrowPrincipal, savedPrincipal } from './principal.ts'
import { fixedRead, readResult } from './fixed-read.ts'
import { activeStanding, type Arrival, callKind, dropGrant, EFFECT_CHANGED, giveBack, grantStatements, heldDigest, kindOf, NOT_USED_UP, ownerId, standingApplies, type Yes } from './standing.ts'

/** Everyone who approved, still active and still entitled to the approval they gave. */
async function currentApprovers(rt: Runtime, approvals: ApprovalMark[], sponsor: string) {
  const people = new Map<string, Person>()
  for (const mark of approvals) {
    const person = await rt.options.people.person(mark.person)
    if (!person?.active || !(await matchingRefs(rt, person, sponsor, [mark.ref])).length) throw refused('approval_evidence_changed')
    people.set(person.id, person)
  }
  return [...people.values()]
}
/** The scopes the request was made with, or its tool needs, that the grant no longer includes. The agent held or can see each of them. */
const lostScopes = (saved: SavedApproval, tool: { scope: string }, held: readonly string[]) =>
  [...new Set([...saved.principal.scopes, ...tool.scope ? [tool.scope] : []])].filter(scope => !held.includes(scope)).join(' ')
const named = (people: Person[]) => people.map(({ id, name }) => ({ id, name }))

/** This person request executes once and has an audit separate from the held call. A first send whose yes could not be
 * carried out goes back to waiting, with the marks it had `before`. */
export async function executeApproval(rt: Runtime, id: string, saved: SavedApproval, approvals: ApprovalMark[], before: ApprovalMark[], said: Arrival): Promise<{ state: string; code?: string }> {
  const row = newAudit(rt, saved.principal, saved.tool, saved.door, null)
  const args = saved.args!
  row.decision_id = saved.decision_id
  row.operation_id = saved.principal.operationId ?? saved.decision_id
  row.idempotency_key = saved.key
  if (saved.tool === 'resources/read') row.resource = String(args.uri)
  else row.resource = saved.summary.nativeTarget ?? null
  let result = { ...saved.result }, locked = false, effects: Effect[] = [], evidence = saved.evidence
  let execution: ApprovalExecution | undefined
  const by = [...new Set(approvals.map(mark => mark.person))]
  let people: Person[] = [], given: { yes?: Yes; standing_approval?: string } | undefined
  try {
    let principal = await livePrincipal(rt, savedPrincipal({ ...saved.principal, operationId: saved.principal.operationId ?? saved.decision_id, idempotencyKey: saved.key }, saved.door)), state = await policyState(rt)
    const tool = savedTool(rt, saved.tool, args), scopes = principal?.scopes ?? []
    if (tool?.authority === 'none') row.authority = 'none'
    const refusal = policyRefusal(rt, state, tool?.classes)
    if (saved.principal.consent && state.revoked.consents.includes(saved.principal.consent)) result = { ...result, outcome: 'refused', code: 'consent_revoked' }
    else if (!principal || !tool) result = { ...result, outcome: 'refused', code: 'sponsor_unavailable' }
    else if (lostScopes(saved, tool, scopes)) result = { ...result, outcome: 'refused', code: 'insufficient_scope', fields: { scope: lostScopes(saved, tool, scopes) } }
    else if (refusal) result = { ...result, outcome: 'refused', ...refusal }
    // A fixed read is paid once and collected under the policy it was asked under.
    else if (saved.evidence.fixedRead && state.revision !== saved.revision) result = { ...result, outcome: 'refused', code: 'approval_evidence_changed' }
    else {
      execution = { id, saved, seq: state.seq, revision: state.revision }
      await checkApproval(rt, execution)
      people = await currentApprovers(rt, approvals, principal.person.id)
      let ctx = context(rt, principal, saved.door, [], named(people))
      const target = await nativeTarget(tool, args, ctx)
      if (saved.tool !== 'resources/read') row.resource = target
      const authority = typeof tool.authority === 'function' ? await tool.authority(args, ctx) : null
      const currentRevision = tool.revision && saved.expected_revision !== undefined ? await tool.revision(args, ctx) : undefined
      if (tool.widens === false && authority?.widens) result = { ...result, outcome: 'refused', code: 'narrowing_contract_violation' }
      else if (selfEscalation(authority, principal)) result = { ...result, outcome: 'refused', code: 'self_escalation' }
      else if (tool.revision && saved.expected_revision !== undefined && currentRevision !== saved.expected_revision) result = { ...result, outcome: 'refused', code: 'revision_conflict', fields: { current_revision: currentRevision } }
      else {
        let classes = await classify(tool, args, ctx)
        row.classes = classes
        const admission = await acquireDecision(rt, row.id)
        locked = !!admission
        if (!locked) throw new Error('decision_busy')
        if (admission === 'waited') {
          const current = await livePrincipal(rt, principal)
          state = await policyState(rt)
          if (principal.consent && state.revoked.consents.includes(principal.consent)) throw refused('consent_revoked')
          if (!current || revoked(state, principal)) throw refused('sponsor_unavailable')
          const agent = await rt.options.db.prepare('SELECT revoked,sponsor FROM agent_door_agents WHERE id=?').bind(principal.agent.id).first<{ revoked: number; sponsor: string }>()
          if (agent?.revoked || agent && agent.sponsor !== principal.person.id) throw refused('sponsor_unavailable')
          const lost = lostScopes(saved, tool, current.scopes)
          if (lost) throw refused('insufficient_scope', { scope: lost })
          const refusal = policyRefusal(rt, state, tool.classes)
          if (refusal) throw refused(refusal.code, refusal.fields)
          if (saved.evidence.fixedRead && state.revision !== saved.revision) throw refused('approval_evidence_changed')
          if (rt.now() >= Date.parse(saved.expires_at)) throw refused('approval_expired')
          principal = current
          people = await currentApprovers(rt, approvals, principal.person.id)
          ctx = context(rt, principal, saved.door, [], named(people))
          const authority = typeof tool.authority === 'function' ? await tool.authority(args, ctx) : null
          if (tool.widens === false && authority?.widens) throw refused('narrowing_contract_violation')
          if (selfEscalation(authority, principal)) throw refused('self_escalation')
          if (tool.revision && saved.expected_revision !== undefined) {
            const current = await tool.revision(args, ctx)
            if (current !== saved.expected_revision) throw refused('revision_conflict', { current_revision: current })
          }
          classes = await classify(tool, args, ctx)
          row.classes = classes
        }
        const sums = await usage(rt, state.document!, principal)
        const policy = decide({ document: state.document, revision: state.revision, call: { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id, classes }, usageToday: usageToday(sums) })
        const company = policy.result === 'blocked' || policy.result === 'unset' ? undefined : await companyDecision(rt, saved.tool, args, classes, target, policy, ctx)
        let fresh = restrictDecision(policy, company)
        const first = saved.standing, yes = approvals.at(-1)?.yes, owner = first ? await ownerId(rt, people[0]!) : null
        const stands = !!first && standingApplies(tool, first.surface, state.document, fresh, { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id }, company)
        if (stands) fresh = holdDecision(fresh)
        evidence = { ...(stands ? { firstSend: first!.surface } : {}), document: state.document!, usage: sums, classes, result: fresh.result, rules: fresh.classes, ...(company ? { company_policy: company } : {}) }
        result.decision = { ...(company ? { company_policy: company } : {}), id: saved.decision_id, disposition: fresh.result, revision: state.revision, classes: fresh.classes.map(item => ({ ...item, facts: classes.find(value => value.class === item.class)!.facts })) }
        recordDecision(row, result.decision)
        // What the person saw must still be what runs. The policy is decided again as it stands now: it can forbid the
        // action or ask for someone else, and a yes already given is enough where it asks for less.
        const shown = { ...await summary(tool, args, ctx, target), ...(saved.evidence.company_policy ? { company_policy: saved.evidence.company_policy } : {}) }
        // A first send must also still be the same kind on the same action, asked of whoever is the owner now. The tool
        // answers as it did when it was asked, before anybody had approved.
        const surface = first && await callKind(tool, args, context(rt, principal, saved.door, []), classes)
        const kind = first && surface === first.surface && owner ? await kindOf(tool, args, classes, surface, owner) : undefined
        if (first && !kind || !sameFacts(saved.classes, classes) || await heldDigest(shown, kind) !== saved.summary_sha256) throw refused('approval_evidence_changed')
        if (yes === 'standing' && (!stands || tool.standing!.once)) throw refused(EFFECT_CHANGED)
        if (company?.decision === 'deny') throw refused('company_policy_denied', { rule: company.rule, revision: company.revision })
        if (fresh.result === 'blocked') throw refused('policy_blocked', { class: fresh.deciding!.class, rule: fresh.deciding!.rule, revision: state.revision, setup_url: setupUrl(rt, state) })
        if (fresh.result === 'unset') throw refused('policy_unset', { unanswered: fresh.unset, setup_url: setupUrl(rt, state) })
        for (const ref of fresh.approvers ?? [])
          if (!(await Promise.all(people.map(person => matchesRef(rt, person, principal!.person.id, ref)))).some(Boolean)) throw refused('approval_evidence_changed')
        if (tool.fixedRead || saved.evidence.fixedRead) {
          evidence.fixedRead = await fixedRead(tool, args, ctx, target)
          if (evidence.fixedRead !== saved.evidence.fixedRead) throw refused('approval_evidence_changed')
        }
        row.approval = { id, by }
        if (rt.now() >= Date.parse(saved.expires_at)) throw refused('approval_expired')
        execution.seq = state.seq
        execution.revision = state.revision
        await checkApproval(rt, execution)
        await startExecution(rt, row, principal, classes, state, evidence, true, undefined, undefined,
          yes === 'standing' ? await grantStatements(rt, state, row.id, id, said, kind!, owner!, people[0]!) : undefined)
        locked = false
        given = {}
        // The receipt says what the yes did: a lasting one that was taken back before this started covered this send alone.
        const lasting = first && yes === 'standing' ? await activeStanding(rt, state, first.surface) : null
        if (first) given = { yes: lasting ? 'standing' : 'once', ...(lasting ? { standing_approval: lasting.id } : {}) }
        const admitted = principal
        execution.runner = { id: row.id, audit: JSON.stringify(row), marks: JSON.stringify(approvals), async recheck() {
          const current = await narrowPrincipal(rt, admitted)
          const lost = lostScopes(saved, tool, current.scopes)
          if (lost) throw refused('insufficient_scope', { scope: lost })
          await currentApprovers(rt, approvals, admitted.person.id)
          await captureFence(rt, saved.tool, args, ctx)
          if (!tool.revision || await tool.revision(args, ctx) !== saved.expected_revision ||
              canonical(await nativeTarget(tool, args, ctx)) !== canonical(target) ||
              !sameFacts(classes, await classify(tool, args, ctx))) throw refused('approval_evidence_changed')
          const native = await companyDecision(rt, saved.tool, args, classes, target, policy, ctx)
          if (canonical(native ?? null) !== canonical(company ?? null)) throw refused('approval_evidence_changed')
        } }
        const run = await runTool(rt, tool, args, principal, result, saved.door, named(people), row.id, execution)
        result = run.result; effects = run.effects
      }
    }
  } catch (cause) {
    const kept = ['decision_busy', 'approval_evidence_changed', 'consent_revoked', 'approval_unbound', 'approval_authority_lost', 'sponsor_unavailable']
    const own = cause instanceof ToolRefusal && (locked || kept.includes(cause.code) || rt.options.companyPolicy && ['company_policy_invalid', 'company_policy_unavailable'].includes(cause.code))
    if (cause instanceof ToolRefusal && locked) result.fields = cause.details
    result = { ...result, outcome: 'refused', code: own ? cause.code : cause instanceof Error && kept.includes(cause.message) ? cause.message : 'execution_failed', message: own ? cause.message : undefined }
  } finally { if (locked) await releaseDecision(rt, row.id) }
  // Nothing was started, for a reason that says nothing about this request: it waits for the owner again.
  if (saved.standing && !given && NOT_USED_UP.includes(result.code!) && await giveBack(rt, id, before)) return { state: 'pending', code: result.code }
  // A thrown error after dispatch cannot prove that no native effect landed.
  const uncertain = execution?.dispatched && result.outcome !== 'done' &&
    (execution.committed || result.code === 'execution_failed' || result.code === 'output_invalid')
  if (uncertain) result = { ...saved.result, outcome: 'refused', code: 'approval_uncertain' }
  if (result.outcome === 'done') result.receipt = { id: crypto.randomUUID(), decision_id: saved.decision_id, approval_id: id, prepared_by: preparedBy(saved.principal), approved_by: by, ...given }
  result.execution_id = row.id
  const state = result.outcome === 'done' ? 'executed' : uncertain ? 'uncertain' : 'refused'
  const stored = await retire(rt.options.db, result), dropped = await payloadDropped(rt.options.db, saved.summary)
  // Keep the recorded outcome durable before attempting the final audit write.
  await rt.options.db.batch([
    rt.options.db.prepare(`UPDATE agent_door_approvals SET state=?,result=${stored.sql},saved=${dropped.sql} WHERE id=? AND state='executing' AND json_extract(saved,'$.tombstone') IS NULL`).bind(state, stored.value, dropped.value, id),
    ...(saved.key === null ? [] : [rt.options.db.prepare(`UPDATE agent_door_calls SET state=?,outcome=${stored.sql},expires_at=coalesce(expires_at,?) WHERE agent=? AND key=? AND decision_id=?`)
      .bind(uncertain ? 'uncertain' : result.outcome, stored.value, rt.now() + REPLAY_WINDOW_MS, saved.principal.agent.id, saved.claimKey ?? saved.key, saved.decision_id)]),
    // Refused for certain, by the door or by the tool: a send that did not go out leaves no lasting yes behind.
    ...(given && approvals.at(-1)!.yes === 'standing' && state === 'refused' ? [dropGrant(rt, id)] : []),
  ])
  if (row.outcome === 'running') row.outcome = result.outcome
  outcomeRow(row, result); row.approval = { id, by }
  if (evidence.fixedRead && result.outcome === 'done') evidence.readResult = await readResult(withoutPayload(saved), approvals, result, row, evidence)
  await audit(rt, row, evidence)
  await appendEvents(rt, effects.map(effect => ({ ...effect, actor: { kind: 'agent', ...preparedBy(saved.principal) } })), row.id)
  return { state, code: result.code }
}

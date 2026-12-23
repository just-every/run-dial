import { approvalState, type ApprovalMark, type SavedApproval } from './approvals.ts'
import { usage, usageToday } from './audit.ts'
import { answerPull, describes } from './business-pull.ts'
import { businessRunning } from './business-state.ts'
import { describeRequest } from './business-today.ts'
import { companyDecision, restrictDecision } from './company-policy.ts'
import { classify, context, livePrincipal, sameFacts, selfEscalation, summary } from './execution.ts'
import { matchesRef } from './people.ts'
import { decide } from './policy/decide.ts'
import { document_sha256 } from './policy/document.ts'
import { policyState } from './policy-store.ts'
import { savedTool } from './resource-tool.ts'
import { callKind, heldDigest, kindOf, ownerId, standingApplies } from './standing.ts'
import { nativeTarget } from './target.ts'
import type { Person, PolicyState, Runtime } from './types.ts'

export const NATIVE_APPROVAL_READ_PATH = '/api/rer/native-approval-read'
const OWNER_AUTHORITY = 'Rer-Native-Approval-Owner-Authority', POLICY_CHANGE = 'Rer-Native-Approval-Policy-Change'
type Waiting = 'once' | 'standing' | 'ended'

/** What the owner's yes would do now, decided as the yes itself decides it (approval-execution.ts): the same act on the same words under
 * the policy in force. `ended`: a yes can no longer carry it out. Null: nothing can be said now, and the request keeps waiting. */
async function waiting(rt: Runtime, saved: SavedApproval, state: PolicyState, owner: Person): Promise<Waiting | null> {
  const principal = await livePrincipal(rt, saved.principal), tool = savedTool(rt, saved.tool, saved.args!)
  if (!tool) return 'ended'
  if (!principal || tool.scope && !principal.scopes.includes(tool.scope) || saved.principal.scopes.some(scope => !principal.scopes.includes(scope))) return null
  const args = saved.args!, first = saved.standing, ctx = context(rt, principal, saved.door, [])
  const authority = typeof tool.authority === 'function' ? await tool.authority(args, ctx) : null
  if (tool.widens === false && authority?.widens || selfEscalation(authority, principal) || saved.evidence.fixedRead && state.revision !== saved.revision ||
    tool.revision && saved.expected_revision !== undefined && await tool.revision(args, ctx) !== saved.expected_revision) return 'ended'
  const target = await nativeTarget(tool, args, ctx), classes = await classify(tool, args, ctx)
  const surface = first && await callKind(tool, args, ctx, classes), member = await ownerId(rt, owner)
  const kind = first && surface === first.surface && member ? await kindOf(tool, args, classes, surface, member) : undefined
  const shown = { ...await summary(tool, args, ctx, target), ...(saved.evidence.company_policy ? { company_policy: saved.evidence.company_policy } : {}) }
  if (first && !kind || !sameFacts(saved.classes, classes) || await heldDigest(shown, kind) !== saved.summary_sha256) return 'ended'
  const call = { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id, classes }
  const under = (used: Parameters<typeof decide>[0]['usageToday']) => decide({ document: state.document, revision: state.revision, call, usageToday: used })
  const policy = under(usageToday(await usage(rt, state.document!, principal)))
  // A cap that is used up today lets a yes through again tomorrow.
  if (policy.result === 'blocked') return under(() => 0).result === 'blocked' ? 'ended' : null
  if (policy.result === 'unset') return 'ended'
  const company = await companyDecision(rt, saved.tool, args, classes, target, policy, ctx), fresh = restrictDecision(policy, company)
  if (fresh.result === 'blocked') return 'ended'
  for (const ref of fresh.approvers ?? []) if (!await matchesRef(rt, owner, principal.person.id, ref)) return 'ended'
  // The test the send makes of a lasting yes (approval-execution.ts), so that none is offered which it would refuse: a limit used up
  // today, or a company rule that holds the act now, leaves a yes for this one only.
  return first && standingApplies(tool, first.surface, state.document, fresh, call, company) && !tool.standing!.once ? 'standing' : 'once'
}

/** The Business reads one waiting request, or how it ended, to show it on the owner's Today. The owner still answers it here. */
export async function relayNativeApproval(rt: Runtime, request: Request): Promise<Response> {
  const owned = request.headers.get(OWNER_AUTHORITY) === 'v1', follows = request.headers.get(POLICY_CHANGE) === 'v1'
  const response = await answerPull(rt, request, { type: 'rer-native-approval-read+jwt', name: 'native_approval',
    claims: ['business', 'manager', 'owner', 'approval', 'decision'], async answer({ business, manager, owner, approval, decision }) {
      const { db, people } = rt.options
      const row = await db.prepare('SELECT state,saved,version,approvals FROM agent_door_approvals WHERE id=?').bind(approval).first<{ state: string; saved: string; version: number; approvals: string }>()
      const saved: SavedApproval | null = row && JSON.parse(row.saved), asked = saved?.today, state = await policyState(rt)
      if (!row || !saved || !asked || asked.decision !== decision || asked.actor !== manager || asked.business !== business || asked.owner !== owner ||
        asked.installation !== rt.options.trust!.installationId ||
        state.business !== business || state.paused || state.localPaused || !state.document || !state.revision || state.seq === null || !state.expires ||
        !await businessRunning(people)) return null
      const person = await people.sponsor({ sub: owner })
      if (!person?.active || person.id !== asked.native_owner || await ownerId(rt, person) !== owner) return null
      let status = approvalState(row.state, saved.expires_at, rt.now()), stands = false
      if (status === 'expired') status = 'ended'
      // A yes that is being carried out can still be given back, and then the request waits as before (approval-execution.ts).
      if (status === 'executing' && (JSON.parse(row.approvals) as ApprovalMark[]).some(mark => rt.now() - Date.parse(mark.at) < 60_000)) return null
      if (status === 'pending') {
        if (!follows && state.revision !== asked.policy.revision) return null
        const now = await waiting(rt, saved, state, person)
        if (!now) return null
        stands = now === 'standing'
        if (now === 'ended') status = now
      }
      // Nothing moved while it was judged.
      const { seq } = await policyState(rt), now = rt.now()
      if (seq !== state.seq || !await db.prepare('SELECT 1 FROM agent_door_approvals WHERE id=? AND version=? AND state=?').bind(approval, row.version, row.state).first()) return null
      const deadline = Math.min(Date.parse(saved.expires_at), state.expires, owned ? Infinity : asked.grant_expires * 1000)
      if (now >= (status === 'pending' ? deadline : state.expires)) return null
      const iso = (at: number) => new Date(at).toISOString()
      return { business, installation: asked.installation, owner, native_owner: person.id, sponsor: saved.principal.person.id, actor: manager,
        approval, decision, tool: asked.tool, rule: asked.rule, summary_sha256: asked.summary_sha256, effect: asked.effect,
        named_approver: 'person:' + owner, path: '/agents/approvals/' + approval, policy: asked.policy, state: status,
        local_stopped: false, business_stopped: false, observed_at: iso(now), grant_expires_at: iso(asked.grant_expires * 1000), lease_expires_at: iso(state.expires),
        approval_expires_at: saved.expires_at, act_by: iso(deadline), standing: stands,
        ...(owned ? { owner_authority: 'native_owner' } : {}),
        ...(follows ? { decided_under: { catalogue: state.document.catalogue, revision: state.revision, sequence: state.seq, digest: await document_sha256(state.document) } } : {}),
        ...(describes(request) ? { classes: asked.classes, ...(status === 'pending' ? { ask: describeRequest(rt, saved) } : {}) } : {}) }
    } })
  if (follows) response.headers.set(POLICY_CHANGE, 'v1')
  return response
}

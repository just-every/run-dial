import type { ApprovalMark, SavedApproval } from './approvals.ts'
import { usageToday, type SqlGuard } from './audit.ts'
import { businessRunning } from './business-state.ts'
import { STANDING_RULE } from './company-policy.ts'
import { digest } from './execution.ts'
import { businessRole, matchesRef } from './people.ts'
import { decide, type Decision, type PolicyCall } from './policy/decide.ts'
import type { ApproverRef, Disposition, PolicyDocument } from './policy/document.ts'
import type { ClassId } from './policy/catalogue.ts'
import type { ClassAndFacts, CompanyPolicyDecision, Person, PolicyState, Principal, Runtime, StandingGuard, ToolContext, ToolDefinition } from './types.ts'

/**
 * The door's own hold on a new way of writing to customers. A tool declares its kinds in `standing`. Where the owner
 * is silent on customer sends and policy would still let the call run, the first call of a kind waits for the owner's
 * yes on the exact words. A lasting yes writes one row together with the start of the send it was given for. Later
 * calls of the kind run while that row is active, and taking it back ends it. A policy rule that names customer sends
 * and lets them go is the owner's yes already. An approval rule, block or company hold is stricter: it keeps deciding
 * and this hold stays out of its way.
 */
export interface StandingKind { surface: string; owner: string; rule: string; classes: ClassId[]; fingerprint: string }
export interface StandingRow {
  id: string; business: string; installation: string; owner: string; native_owner: string; surface: string
  rule: string; classes: string; granted_at: string; granted_by_approval: string; revoked_at: string | null; revoked_by: string | null
}
/** What a yes did: `once` covered that request alone, `standing` also lets later ones of its kind run. */
export type Yes = 'once' | 'standing'
export const isYes = (value: unknown): value is Yes => value === 'once' || value === 'standing'

/** The answer to a yes that would now do something else than its page said. The request keeps waiting. */
export const EFFECT_CHANGED = 'approval_effect_changed'
export const STANDING_WITHDRAWN = 'standing_approval_withdrawn'

const SENDS = 'external'
type StandingCall = Pick<PolicyCall, 'seed'> & Partial<Pick<PolicyCall, 'specialist' | 'agent'>>
const callOf = (rt: Runtime, agent: Principal['agent']) => ({ seed: rt.options.seed, specialist: agent.specialist ?? null, agent: agent.id })
/** The call runs without anybody's yes: now, or with a review afterwards. */
const goes = (action: Disposition | 'unset') => action === 'autonomous' || action === 'review'

/** The owner already answered for customer sends: a rule that names their class, and not only `*`, lets them go. A rule
 * for one seed, specialist or agent answers for that one alone. */
export const answersSends = (document: PolicyDocument, call: StandingCall) => document.rules.some(rule => rule.class === SENDS && goes(rule.do) &&
  (['seed', 'specialist', 'agent'] as const).every(key => rule[key] === undefined || rule[key] === call[key]))

/** Whether the first yes decides this call: policy lets it run, the owner said nothing that names customer sends, and no
 * company rule holds it. A `*` rule names none, whatever limits it carries. */
export function standingApplies(tool: ToolDefinition | undefined, surface: string | null, document: PolicyDocument | null,
  decision: Pick<Decision, 'result'>, call: StandingCall, company?: CompanyPolicyDecision | null): boolean {
  if (!surface || !tool?.standing || !Object.hasOwn(tool.standing.words, surface) || !document || company && company.decision !== 'allow') return false
  return goes(decision.result) && !answersSends(document, call)
}

/** The kind this call sends, or null when it is no new way of writing to a customer. The tool answers from its own records. */
export async function callKind(tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext, classes: ClassAndFacts[]): Promise<string | null> {
  if (!tool.standing) return null
  const surface = await tool.standing.kind(args, ctx, classes)
  // An undeclared kind must not slip past the owner.
  if (surface !== null && !Object.hasOwn(tool.standing.words, surface)) throw new Error('standing_kind_invalid')
  return surface
}

/** The exact action a yes covers and the sentence on what a lasting one allows, bound into the digest the person's answer
 * names. A tool update that rewords the kind closes the request, so no yes stands on words its page did not show. */
const firstSendFingerprint = (tool: ToolDefinition, args: Record<string, unknown>, classes: ClassAndFacts[], surface: string) =>
  digest({ tool: tool.name, arguments: args, classes: [...classes].sort((a, b) => a.class.localeCompare(b.class)), surface, words: tool.standing!.words[surface] })
export const heldDigest = (summary: unknown, kind?: StandingKind) => digest(kind ? { summary, effect: kind.fingerprint } : summary)
export async function kindOf(tool: ToolDefinition, args: Record<string, unknown>, classes: ClassAndFacts[], surface: string, owner: string): Promise<StandingKind> {
  return { surface, owner, rule: STANDING_RULE, classes: classes.map(item => item.class).sort(), fingerprint: await firstSendFingerprint(tool, args, classes, surface) }
}

/** The owner's id where policy names them: their Business member id, or their id here when the app has its own policy. */
export async function ownerId(rt: Runtime, person: Person | null): Promise<string | null> {
  if (!person?.active) return null
  if (!rt.options.trust) return businessRole(rt.options.people, person) === 'owner' ? person.id : null
  const member = await rt.options.people.businessMember?.(person)
  return member?.role === 'owner' ? member.id : null
}
/** Whom the hold asks. An agent acting for the owner names them; otherwise the owner's role answers. */
export async function standingOwner(rt: Runtime, principal: Principal): Promise<{ ref: ApproverRef; owner: string }> {
  const owner = await ownerId(rt, principal.person)
  return owner ? { ref: `person:${owner}`, owner } : { ref: 'role:owner', owner: '' }
}

/** A row counts for one Business and installation, or for this app's own address while it has its own policy. */
function place(rt: Runtime, state: Pick<PolicyState, 'business'>) {
  const { trust, origin } = rt.options
  return trust ? { business: state.business ?? '', installation: trust.installationId } : { business: '', installation: origin }
}
/** Agents may act at all: nobody pressed Pause and the Business did not stop. Read in the write it guards. */
const running = (rt: Runtime) => `EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0${rt.options.trust ? " AND json_extract(envelope,'$.paused')=0" : ''})${rt.options.trust ? ` AND (${rt.options.people.businessRunningSql ?? '1'})` : ''}`

const unrevoked = (rt: Runtime, state: Pick<PolicyState, 'business'>, surface: string) => {
  const { business, installation } = place(rt, state)
  return rt.options.db.prepare('SELECT * FROM agent_door_standing_approvals WHERE business=? AND installation=? AND surface=? AND revoked_at IS NULL')
    .bind(business, installation, surface).first<StandingRow>()
}
/** The active row of a kind, while the person who said yes is still the owner. */
export async function activeStanding(rt: Runtime, state: Pick<PolicyState, 'business'>, surface: string): Promise<StandingRow | null> {
  const row = await unrevoked(rt, state, surface)
  return row && await rowStands(rt, row, state) ? row : null
}
async function rowStands(rt: Runtime, row: StandingRow, state: Pick<PolicyState, 'business'>) {
  const { business, installation } = place(rt, state)
  return row.business === business && row.installation === installation && (!rt.options.trust || await businessRunning(rt.options.people))
    && await ownerId(rt, await rt.options.people.person(row.native_owner)) === row.owner
}

/** Asserted when the send starts, and offered to the tool's own write: a take-back or a Stop that lands first refuses it. */
export function standingGuard(rt: Runtime, row: StandingRow): StandingGuard {
  return { sql: `EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE id=? AND owner=? AND native_owner=? AND revoked_at IS NULL) AND ${running(rt)}`,
    values: [row.id, row.owner, row.native_owner], standing: row.id }
}

/** When a yes reached the door, and how many lasting yeses of its kind had ended by then. Read before anything else about the
 * answer. A take-back that storage saw after this came later, also where the clocks are equal or uneven. */
export interface Arrival { at: string; ended: number }
export async function arrival(rt: Runtime, approval: string): Promise<Arrival> {
  const at = new Date(rt.now()).toISOString()
  if (!offersStanding(rt)) return { at, ended: 0 }
  try {
    return { at, ended: await rt.options.db.prepare(`SELECT count(*) AS ended FROM agent_door_standing_approvals WHERE revoked_at IS NOT NULL
      AND surface=(SELECT json_extract(saved,'$.standing.surface') FROM agent_door_approvals WHERE id=?)`).bind(approval).first<number>('ended') ?? 0 }
  } catch (cause) {
    // An app that declared kinds before it applied the table still answers every other request. Nothing was ever taken back there.
    if (!/no such table: agent_door_standing_approvals/.test(String(cause))) throw cause
    return { at, ended: 0 }
  }
}

/** Written in the batch that starts the send this yes was given for, so a yes that sends nothing leaves nothing standing.
 * A take-back answers every yes that arrived before it (`said`), also one whose send had not started then: that send goes,
 * and nothing stands. A row that no longer counts, because its giver is no longer the owner, ends first: it would hold the
 * kind's one active place. That end is no take-back, and `changes()` says whether it was this one that ended it. */
export async function grantStatements(rt: Runtime, state: PolicyState, execution: string, approval: string, said: Arrival, kind: StandingKind, owner: string, person: Person) {
  const { business, installation } = place(rt, state), at = new Date(rt.now()).toISOString()
  const old = await unrevoked(rt, state, kind.surface)
  const ended = old && !await rowStands(rt, old, state) ? [rt.options.db.prepare(`UPDATE agent_door_standing_approvals SET revoked_at=?,revoked_by=?
    WHERE id=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=?)`).bind(at, person.id, old.id, execution)] : []
  const own = ended.length ? 'changes()' : '0'
  return [...ended, rt.options.db.prepare(`INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM agent_door_usage WHERE decision_id=?)
      AND EXISTS(SELECT 1 FROM agent_door_approvals WHERE id=? AND state='executing' AND json_extract(saved,'$.withdrawn') IS NULL)
      AND NOT EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE business=? AND installation=? AND surface=? AND revoked_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE business=? AND installation=? AND surface=? AND revoked_at>? AND NOT (id=? AND ${own}=1))
      AND (SELECT count(*) FROM agent_door_standing_approvals WHERE surface=? AND revoked_at IS NOT NULL)<=?+${own}`)
    .bind(crypto.randomUUID(), business, installation, owner, person.id, kind.surface, kind.rule, JSON.stringify(kind.classes), at, approval,
      execution, approval, business, installation, kind.surface, business, installation, kind.surface, said.at, old?.id ?? '', kind.surface, said.ended)]
}

/** A yes is given with the start of one send. Where that send then certainly did not go out, its lasting yes goes too:
 * the next one asks again. One already taken back stays on record: the take-back still answers what was said before it. */
export const dropGrant = (rt: Runtime, approval: string) =>
  rt.options.db.prepare('DELETE FROM agent_door_standing_approvals WHERE granted_by_approval=? AND revoked_at IS NULL').bind(approval)

/** A yes the door could not even start is not used up: the request waits as before, unless a Stop or an erasure ended it. */
export async function giveBack(rt: Runtime, id: string, approvals: ApprovalMark[]): Promise<boolean> {
  const changed = await rt.options.db.prepare(`UPDATE agent_door_approvals SET state='pending',approvals=?,version=version+1
    WHERE id=? AND state='executing' AND result IS NULL AND json_extract(saved,'$.withdrawn') IS NULL AND json_extract(saved,'$.tombstone') IS NULL`)
    .bind(JSON.stringify(approvals), id).run()
  return changed.meta.changes > 0
}
export const NOT_USED_UP = [EFFECT_CHANGED, 'decision_busy', 'policy_unavailable', 'company_policy_unavailable']

/** What a yes to a waiting first send would do under the policy in force. The page says it and posts it, and the send
 * decides it again. `none`: the policy no longer lets a yes carry it out, for the reason in `over`. */
export async function yesEffect(rt: Runtime, saved: SavedApproval, state: PolicyState, person: Person): Promise<{ yes: Yes | 'none'; over?: string }> {
  const { principal } = saved, tool = rt.tools.find(tool => tool.name === saved.tool)
  const decision = decide({ document: state.document, revision: state.revision, call: { ...callOf(rt, principal.agent), classes: saved.classes }, usageToday: usageToday({}) })
  if (decision.result === 'blocked') return { yes: 'none', over: 'policy_blocked' }
  if (decision.result === 'unset') return { yes: 'none', over: 'policy_unset' }
  for (const ref of decision.approvers ?? []) if (!await matchesRef(rt, person, principal.person.id, ref)) return { yes: 'none', over: 'approval_evidence_changed' }
  const stands = standingApplies(tool, saved.standing!.surface, state.document, decision, callOf(rt, principal.agent), saved.evidence.company_policy)
  return { yes: stands && !tool!.standing!.once && await ownerId(rt, person) ? 'standing' : 'once' }
}

/** Whether a row would answer the next call of its kind now. It covers any agent, so a rule for one agent counts too. */
export async function inForce(rt: Runtime, row: StandingRow, state: PolicyState): Promise<boolean> {
  if (row.revoked_at || state.paused || state.localPaused || !await rowStands(rt, row, state)) return false
  return standingApplies(kindTool(rt, row.surface), row.surface, state.document, expected(rt, state, JSON.parse(row.classes)), { seed: rt.options.seed })
}
/** The policy's answer for these classes before their facts are known. */
const expected = (rt: Runtime, state: PolicyState, classes: ClassId[], agent: Principal['agent'] = { id: '', name: '' }) =>
  decide({ document: state.document, revision: state.revision, call: { ...callOf(rt, agent), classes: classes.map(cls => ({ class: cls, facts: { measure: 1 } })) }, usageToday: usageToday({}) })

export const offersStanding = (rt: Runtime) => rt.tools.some(tool => tool.standing)
export const kindTool = (rt: Runtime, surface: string) => rt.tools.find(tool => tool.standing && Object.hasOwn(tool.standing.words, surface))
export const kindWords = (rt: Runtime, surface: string) => kindTool(rt, surface)?.standing?.words[surface] ?? null

/** What an agent reads in tools/list, before it calls: whether each kind still waits for the owner's first yes. */
export async function standingNotice(rt: Runtime, state: PolicyState, tool: ToolDefinition, principal: Principal) {
  const decision = expected(rt, state, tool.classes, principal.agent)
  const kinds = await Promise.all(Object.entries(tool.standing!.words).map(async ([surface, words]) => ({ surface, words,
    yes: decision.result === 'approval' ? 'each_time' as const
      : goes(decision.result) && answersSends(state.document!, callOf(rt, principal.agent)) ? 'not_needed' as const
      : !standingApplies(tool, surface, state.document, decision, callOf(rt, principal.agent)) ? 'policy' as const
      : tool.standing!.once ? 'each_time' as const
      : await activeStanding(rt, state, surface) ? 'standing' as const : 'needed' as const })))
  return { kinds, text: kinds.map(({ words, yes }) => `${words} ${notices[yes]}`).join(' ') }
}
const notices = {
  needed: '(The owner has not said yes to this yet: the first one waits for them.)',
  standing: '(The owner gave a lasting yes: this goes out without asking.)',
  each_time: '(A person is asked each time.)',
  not_needed: '(Company policy already allows this by name: no first yes is needed. Its limits still apply.)',
  policy: '(Company policy decides each one.)',
}

export async function takeBack(rt: Runtime, id: string, person: Person): Promise<boolean> {
  const changed = await rt.options.db.prepare('UPDATE agent_door_standing_approvals SET revoked_at=?,revoked_by=? WHERE id=? AND native_owner=? AND revoked_at IS NULL')
    .bind(new Date(rt.now()).toISOString(), person.id, id, person.id).run()
  return changed.meta.changes > 0
}
export const asGuard = (guard: StandingGuard): SqlGuard => ({ sql: guard.sql, bindings: [...guard.values] })

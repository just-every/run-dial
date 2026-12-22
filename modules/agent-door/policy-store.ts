import { retiredMarker, retire } from './retired-refs.ts'
import { installHead, type PolicyHead } from './policy-head.ts'
import { policyBody, verifiedPolicy } from './policy-input.ts'
import { offers } from './capabilities.mjs'
import { SCHEMA, type PolicyDocument, answered, completeness, document_sha256, validateDocument, DocumentInvalid } from './policy/document.ts'
import { CATALOGUE, classIds } from './policy/catalogue.ts'
import { error, json } from './errors.ts'
import type { PolicyState, Runtime } from './types.ts'

// Local credentials already carry the sponsor and scopes. A paired Business
// supplies its signed policy, including an explicit removal or pause.
const localDefault: PolicyDocument = {
  schema: SCHEMA, catalogue: CATALOGUE, rules: [
    { id: 'provider-step', class: 'gated', do: 'approval', approver: ['role:owner'], wait: 'P30D' },
    { id: 'payment', class: 'money', do: 'approval', approver: ['role:owner'], wait: 'P30D' },
    { id: 'approved-tools', class: '*', do: 'autonomous' },
  ], spend: { none: true },
}

export async function policyState(rt: Runtime): Promise<PolicyState> {
  const row = await rt.options.db.prepare('SELECT * FROM agent_door_state WHERE id=1').first<{ envelope: string | null; local_document: string | null; local_revision: number; local_paused: number }>()
  const envelope = row?.envelope ? JSON.parse(row.envelope) : null
  const { trust, origin } = rt.options
  const business = trust && envelope && envelope.iss === trust.issuer && envelope.sub === trust.installationId &&
    envelope.aud === origin && origin === trust.appOrigin ? envelope.business : null
  return { revoked: trust ? envelope?.revoked ?? { agents: [], consents: [] } : { agents: [], consents: [] }, business, seq: trust ? envelope?.seq ?? null : null,
    revision: rt.options.trust ? envelope?.revision ?? null : row?.local_revision ?? 0,
    paused: !!rt.options.trust && !!envelope?.paused, localPaused: !!row?.local_paused,
    document: rt.options.trust ? envelope?.document ?? null : row?.local_document ? JSON.parse(row.local_document) : structuredClone(localDefault),
    expires: rt.options.trust ? envelope?.exp * 1000 || null : null, iat: envelope?.iat ?? null }
}
export const declaredClasses = (rt: Runtime) => classIds.filter(cls => rt.tools.some(tool => tool.classes.includes(cls)) || offers(rt.options.capabilities, 'resources') && rt.options.resources?.some(resource => resource.classes.includes(cls)))
export const unanswered = (rt: Runtime, state: PolicyState) => declaredClasses(rt).filter(cls => !answered(state.document, cls))
export const setupUrl = (rt: Runtime, state: PolicyState) => rt.options.trust && state.business
  ? `${rt.options.trust.issuer}/business/${encodeURIComponent(state.business)}/settings/policy` : `${rt.options.origin}/agents`
export function policyRefusal(rt: Runtime, state: PolicyState, classes = declaredClasses(rt)) {
  if (state.paused || state.localPaused) return { code: 'agents_paused' as const, fields: state.paused
    ? { paused_by: 'business', resume_url: setupUrl(rt, state) } : { paused_by: 'local', resume_url: `${rt.options.origin}/agents` } }
  if (rt.options.trust && state.expires !== null && state.expires <= rt.now()) return { code: 'policy_unavailable' as const, fields: { expired_at: new Date(state.expires).toISOString() } }
  const missing = classes.filter(cls => !answered(state.document, cls))
  if (!state.document || missing.length) return { code: 'policy_unset' as const, fields: { unanswered: missing, setup_url: setupUrl(rt, state) } }
  return null
}
export function publicState(rt: Runtime, state: PolicyState) {
  const missing = unanswered(rt, state)
  return { paired: !!rt.options.trust, paused: { business: state.paused, local: state.localPaused }, policy: {
    spend_caps: state.document?.spend && 'caps' in state.document.spend ? 'not_enforced' : state.document?.spend && 'none' in state.document.spend ? 'none' : null,
    source: rt.options.trust ? 'business' : 'local', business: state.business, seq: state.seq, revision: state.revision,
    expires_at: state.expires === null ? null : new Date(state.expires).toISOString(), complete: !!state.document && !missing.length, unanswered: missing,
  } }
}
export async function adoptPolicy(rt: Runtime, request: Request): Promise<Response> {
  const { trust, db } = rt.options
  if (!trust) return error('not_found', 404)
  if (request.method !== 'POST') return error('method_not_allowed', 405)
  let body
  try { body = await policyBody(request) } catch { return error('policy_invalid') }
  if (Object.keys(body).join() !== 'policy' || typeof body.policy !== 'string') return error('policy_invalid')
  const compact = body.policy
  let value
  try { value = await verifiedPolicy(compact, 'rer-agent-policy+jwt', trust) } catch (cause) {
    return cause instanceof DocumentInvalid ? error('policy_document_invalid', 400, { path: cause.path }) : error('policy_invalid')
  }
  const keys = ['v', 'iss', 'aud', 'sub', 'business', 'seq', 'revision', 'paused', 'catalogue', 'document', 'revision_signature', 'iat', 'exp']
  const now = rt.now()
  if (!value || Object.keys(value).some(key => !keys.includes(key) && key !== 'revoked') || keys.some(key => !(key in value))
    || value.v !== 1 || value.iss !== trust.issuer || value.aud !== trust.appOrigin || value.aud !== rt.options.origin
    || new URL(request.url).origin !== value.aud || value.sub !== trust.installationId || value.catalogue !== CATALOGUE
    || typeof value.business !== 'string' || !value.business.trim() || typeof value.paused !== 'boolean'
    || !Number.isSafeInteger(value.seq) || Number(value.seq) < 0 || !Number.isSafeInteger(value.iat) || !Number.isSafeInteger(value.exp)
    || !Number.isFinite(now) || Number(value.iat) > now / 1000 + 30 || Number(value.exp) * 1000 <= now
    || Number(value.exp) <= Number(value.iat) || Number(value.exp) - Number(value.iat) > 900
    || (value.revision !== null && (!Number.isSafeInteger(value.revision) || Number(value.revision) < 1))) return error('policy_invalid')
  if (value.revoked !== undefined) {
    const revoked = value.revoked as Record<string, unknown>
    if (!revoked || typeof revoked !== 'object' || Array.isArray(revoked) || Object.keys(revoked).length !== 2 || ![revoked.agents, revoked.consents].every(list => Array.isArray(list) && list.every(id => typeof id === 'string' && id.trim().length && !id.includes('\0')))) return error('policy_invalid')
  }
  if (value.document !== null) {
    let document: PolicyDocument
    try { document = validateDocument(value.document) } catch (cause) { return error('policy_document_invalid', 400, cause instanceof DocumentInvalid ? { path: cause.path } : {}) }
    const unscoped = document.rules.findIndex(rule => rule.max_per_day !== undefined && rule.seed === undefined)
    if (unscoped !== -1) return error('policy_document_invalid', 400, { path: `$.rules[${unscoped}].seed` })
    const refs = [...new Set([...document.rules.flatMap(rule => rule.approver ?? []), ...document.reviewers ?? []].filter(ref => ref.startsWith('person:')))]
    const unresolved = (await Promise.all(refs.map(async ref => (await rt.options.people.sponsor({ sub: ref.slice(7) }))?.active || await retiredMarker(db, ref) ? null : ref))).filter(ref => ref !== null)
    if (unresolved.length) return error('policy_refs_unresolved', 400, { count: unresolved.length })
    if (typeof value.revision_signature !== 'string') return error('policy_revision_invalid')
    let revision
    try { revision = await verifiedPolicy(value.revision_signature, 'rer-agent-policy-revision+jwt', trust) }
    catch { return error('policy_revision_invalid') }
    if (!revision || (revision.iss !== undefined && revision.iss !== trust.issuer)
      || (revision.catalogue !== undefined && revision.catalogue !== CATALOGUE)
      || revision.business !== value.business || revision.revision !== value.revision || value.revision === null || revision.document_sha256 !== await document_sha256(document)) return error('policy_revision_invalid')
  } else if (value.revision_signature !== null) return error('policy_revision_invalid')
  const receipt = await installHead(rt, value as PolicyHead, compact)
  if (typeof receipt !== 'string') return receipt
  return json({ adopted: { seq: value.seq, revision: value.revision }, door: { classes: declaredClasses(rt).map(cls => ({ class: cls, tools: rt.tools.filter(tool => tool.classes.includes(cls)).map(tool => tool.name).sort().slice(0, 20) })) } },
    200, { 'Rer-Adopted-Policy-Sha256': receipt })
}
export async function localPolicy(rt: Runtime, request: Request): Promise<Response> {
  if (rt.options.trust) return error('policy_managed_by_business', 409)
  if (request.method === 'GET') {
    const state = await policyState(rt)
    return json({ document: state.document, revision: state.revision, complete: !!state.document && !completeness(state.document, declaredClasses(rt)).length })
  }
  if (request.method !== 'PUT') return error('method_not_allowed', 405)
  let document
  try { document = validateDocument((await policyBody(request)).document) }
  catch (cause) { return error('policy_document_invalid', 400, { path: cause instanceof DocumentInvalid ? cause.path : '$' }) }
  if (document.spend && 'caps' in document.spend) return error('spend_caps_not_enforced', 409)
  const problems = completeness(document, declaredClasses(rt))
  if (problems.length) return error('policy_incomplete', 409, { problems })
  const { db } = rt.options
  const stored = await retire(db, document)
  // Compare after retirement, in the write itself. Each path occurs once per
  // validated document. Paths keep array positions and ignore object key order.
  // SQLite splits JSON numbers into integer and real even for equal values.
  const write = db.prepare(`WITH policy AS MATERIALIZED (
      SELECT coalesce((SELECT local_document FROM agent_door_state WHERE id=1), ?) AS current_doc,
        ${stored.sql} AS proposed_doc
    )
    INSERT INTO agent_door_state(id,local_document,local_revision)
    SELECT 1, proposed_doc, 1 FROM policy
    WHERE current_doc <> proposed_doc AND EXISTS (
      SELECT 1 FROM (
        SELECT fullkey,type,atom FROM json_tree(current_doc)
        UNION ALL
        SELECT fullkey,type,atom FROM json_tree(proposed_doc)
      ) GROUP BY fullkey, CASE type WHEN 'real' THEN 'integer' ELSE type END, atom
      HAVING count(*) <> 2
    )
    ON CONFLICT(id) DO UPDATE SET local_document=excluded.local_document,
      local_revision=agent_door_state.local_revision+1`).bind(JSON.stringify(localDefault), stored.value)
  // A no-op has no RETURNING row. Read its revision in the same D1 transaction.
  const [, result] = await db.batch<{ local_revision: number }>([
    write, db.prepare('SELECT local_revision FROM agent_door_state WHERE id=1'),
  ])
  return json({ revision: result.results[0]?.local_revision ?? 0, complete: true })
}

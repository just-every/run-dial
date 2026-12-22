import { canonical, document_sha256 } from './policy/document.ts'
import { policyAdoptedData } from './policy-event.ts'
import { pairingGuard } from './pairing.ts'
import { error, json } from './errors.ts'
import type { AgentEvent, PolicyState, Runtime } from './types.ts'

export type PolicyHead = Pick<PolicyState, 'document' | 'paused' | 'revision'> & {
  v: number; iss: string; aud: string; sub: string; business: string; catalogue: string
  seq: number; iat: number; exp: number; revoked?: PolicyState['revoked']; revision_signature: string | null
}
// Receiver metadata is never accepted on the wire. Legacy rows have only claims.
type Stored = PolicyHead & { receipt_sha256?: string }

async function sha256(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}
const binding = (h: PolicyHead) => [h.iss, h.aud, h.sub, h.business]
const authority = ({ iat, exp, receipt_sha256, ...claims }: Stored) => canonical(claims)
function follows(previous: Stored, next: PolicyHead) {
  if (next.seq < previous.seq || canonical(binding(previous)) !== canonical(binding(next))) return false
  if (next.seq === previous.seq) return next.iat > previous.iat && authority(previous) === authority(next)
  // A higher switch or withdrawal sequence can carry the same immutable revision.
  if (next.revision !== null && next.revision === previous.revision &&
    next.revision_signature !== previous.revision_signature) return false
  for (const kind of ['agents', 'consents'] as const) {
    const offered = new Set(next.revoked?.[kind])
    if (previous.revoked?.[kind].some(id => !offered.has(id))) return false
  }
  return true
}

const read = (db: D1Database) => db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first<string>('envelope')

/** Only the validated signed claims reach this point. Compare the exact row we
 * inspected even on a jump. A racing withdrawal must never be overwritten. */
export async function installHead(rt: Runtime, next: PolicyHead, compact: string) {
  const { db, origin } = rt.options
  const previous = await read(db)
  if (previous !== null && !follows(JSON.parse(previous), next)) return error('policy_stale', 409)
  const digest = await sha256(compact)
  const event: AgentEvent = {
    ...await policyAdoptedData(next), id: crypto.randomUUID(), at: new Date(rt.now()).toISOString(),
    type: 'policy.adopted', uri: `${origin}/agents/policy/${next.seq}`, actor: { kind: 'business' },
  }
  const ready = `(SELECT count(*) FROM sqlite_schema WHERE type='trigger'
    AND name IN ('agent_door_approval_policy','agent_door_approval_withdrawn','agent_door_approval_forget'))=3`
  const pairing = await pairingGuard(db, next)
  const write = db.prepare(`INSERT INTO agent_door_state(id,envelope)
    SELECT 1,? WHERE (SELECT envelope FROM agent_door_state WHERE id=1) IS ?
      AND ? > max(?,unixepoch('subsec')*1000) AND ${ready} ${pairing.sql}
    ON CONFLICT(id) DO UPDATE SET envelope=excluded.envelope`)
    .bind(JSON.stringify({ ...next, receipt_sha256: digest }), previous, next.exp * 1000, rt.now(), ...pairing.bindings)
  // Each following statement is conditional on the preceding write. The
  // installed triggers handle bound pending, executing and retryable reads.
  const statements = [write, db.prepare(`INSERT INTO agent_door_events(id,uri,event)
    SELECT ?,?,? WHERE changes()=1`).bind(event.id, event.uri, JSON.stringify(event))]
  if (next.revoked) statements.push(db.prepare(`UPDATE agent_door_approvals SET state='expired'
    WHERE changes()=1 AND state='pending' AND json_extract(saved,'$.businessAuthority') IS NULL
      AND (json_extract(saved,'$.principal.agent.id') IN (SELECT value FROM json_each(?1,'$.agents'))
        OR json_extract(saved,'$.principal.consent') IN (SELECT value FROM json_each(?1,'$.consents')))`)
    .bind(JSON.stringify(next.revoked)))
  const [result] = await db.batch(statements)
  if (!result.meta.changes) {
    if (!await db.prepare(`SELECT ${ready} AND ? > max(?,unixepoch('subsec')*1000) AS ok`)
      .bind(next.exp * 1000, rt.now()).first('ok')) return error('policy_unavailable', 503)
    return error('policy_stale', 409)
  }
  await rt.options.onEvent?.(event)
  return digest
}

/** Owner reconciliation compares local evidence without returning the signed
 * revision, policy text, person refs, agent IDs or consent IDs. */
export async function ownerHead(rt: Runtime, request: Request) {
  if (!rt.options.trust) return error('not_found', 404)
  if (request.method !== 'GET') return error('method_not_allowed', 405)
  if (new URL(request.url).origin !== rt.options.origin ||
    (request.headers.has('origin') && request.headers.get('origin') !== rt.options.origin)) return error('origin_refused', 403)
  const raw = await read(rt.options.db)
  if (raw === null) return json({ head: null })
  const { receipt_sha256, ...h }: Stored = JSON.parse(raw)
  const fingerprints = (kind: 'agents' | 'consents') =>
    Promise.all((h.revoked?.[kind] ?? []).map(id => sha256(canonical([...binding(h), kind, id]))))
  return json({ head: {
    v: h.v, seq: h.seq, revision: h.revision, paused: h.paused, catalogue: h.catalogue, iat: h.iat, exp: h.exp,
    policy_sha256: receipt_sha256 ?? null, claims_sha256: await sha256(canonical(h)),
    binding_sha256: await sha256(canonical(binding(h))),
    document_sha256: h.document && await document_sha256(h.document),
    revision_signature_sha256: h.revision_signature && await sha256(h.revision_signature),
    revoked_sha256: h.revoked ? { agents: await fingerprints('agents'), consents: await fingerprints('consents') } : null,
  } })
}

import { verifyJws } from './credentials.ts'
import { error, json } from './errors.ts'
import { newAudit, audit } from './audit.ts'
import type { AgentDoorOptions, InstallerJob, Person, Principal, Runtime } from './types.ts'

/** The installing agent's own grant. Install authority is the deploy-held key ring, never a person session. */
export const INSTALLER_GRANT_PATH = '/api/rer/agent-grants'
export const INSTALLER_GRANT_TYPE = 'rer-agent-installer-grant+jwt'
export const INSTALLER_TOKEN = /^rerg_[0-9a-f]{64}$/
export const INSTALLER_MAX_SECONDS = 90 * 86400
const MIN_SECONDS = 3600, REQUEST_WINDOW = 60, CLAIMS = ['agent', 'aud', 'exp', 'expires_in', 'iat', 'job', 'jti', 'scope', 'v']
const AGENT_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/, JTI = /^[\x21-\x7e]{16,128}$/
const SCOPE = /^[\x21-\x7e]+$/

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
const digest = async (token: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
export const installerAgentId = (id: string) => `installer:${id}`

interface GrantRow { id: string; agent: string; agent_name: string; job: string; scopes: string; sponsor: string; issued_at: number; expires_at: number; revoked_at: number | null; revoked_by: string | null; kid: string }

/** Construction-time checks: a declared job names only scopes the door actually serves. */
export function validateInstaller(options: AgentDoorOptions) {
  const installer = options.installer
  if (installer === undefined) return
  if (!record(installer) || typeof installer.sponsor !== 'function' || !Array.isArray(installer.jobs) || !installer.jobs.length) throw new TypeError('Invalid installer grant options')
  if (installer.keys !== null && (!record(installer.keys) || Object.values(installer.keys).some(key => !record(key) || key.kty !== 'EC' || key.crv !== 'P-256' || 'd' in key))) throw new TypeError('Installer keys must be public P-256 JWKs')
  const served = new Set([...options.tools.map(tool => tool.scope), ...options.resources?.flatMap(resource => resource.scope ? [resource.scope] : []) ?? []])
  const ids = new Set<string>()
  for (const job of installer.jobs) {
    if (!record(job) || typeof job.id !== 'string' || !AGENT_ID.test(job.id) || ids.has(job.id) || typeof job.title !== 'string' || !job.title.trim()
      || !Array.isArray(job.scopes) || !job.scopes.length || new Set(job.scopes).size !== job.scopes.length
      || job.scopes.some(scope => typeof scope !== 'string' || !served.has(scope))) throw new TypeError(`Invalid installer job ${String((job as InstallerJob)?.id)}`)
    ids.add(job.id)
  }
}

async function activeSponsor(rt: Runtime): Promise<Person | null> {
  const sponsor = await rt.options.installer!.sponsor()
  if (!sponsor?.active) return null
  const current = await rt.options.people.person(sponsor.id)
  return current?.active && current.id === sponsor.id ? current : null
}

/** POST /api/rer/agent-grants with exactly {"request":"<compact JWS>"}. */
export async function issueInstallerGrant(rt: Runtime, request: Request): Promise<Response> {
  const installer = rt.options.installer
  // Dark until the installation's deployer configures a key ring.
  if (!installer?.keys || !Object.keys(installer.keys).length) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })
  if (request.method !== 'POST') return error('method_not_allowed', 405)
  if (request.headers.has('cookie') || request.headers.has('authorization')) return error('grant_request_invalid')
  let body: unknown
  try {
    const text = await request.text()
    if (text.length > 8192) return error('grant_request_invalid', 413)
    body = JSON.parse(text)
  } catch { return error('grant_request_invalid') }
  if (!record(body) || Object.keys(body).join() !== 'request' || typeof body.request !== 'string') return error('grant_request_invalid')
  const header = (() => { try { return JSON.parse(atob(body.request.split('.')[0]!.replace(/-/g, '+').replace(/_/g, '/'))) } catch { return null } })()
  const claims = await verifyJws(body.request, INSTALLER_GRANT_TYPE, installer.keys)
  const now = rt.now() / 1000
  if (!claims || Object.keys(claims).sort().join() !== CLAIMS.join() || claims.v !== 1 || claims.aud !== `${rt.options.origin}${INSTALLER_GRANT_PATH}`
    || typeof claims.jti !== 'string' || !JTI.test(claims.jti) || typeof claims.iat !== 'number' || typeof claims.exp !== 'number'
    || !Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.iat > now + 30 || claims.exp <= now || claims.exp <= claims.iat
    || claims.exp - claims.iat > REQUEST_WINDOW || !record(claims.agent) || Object.keys(claims.agent).sort().join() !== 'id,name'
    || typeof claims.agent.id !== 'string' || !AGENT_ID.test(claims.agent.id) || typeof claims.agent.name !== 'string'
    || !claims.agent.name.trim() || claims.agent.name.length > 100 || !Number.isSafeInteger(claims.expires_in)
    || (claims.expires_in as number) < MIN_SECONDS || (claims.expires_in as number) > INSTALLER_MAX_SECONDS
    || typeof claims.job !== 'string' || typeof claims.scope !== 'string' || !claims.scope.split(' ').every(scope => SCOPE.test(scope)))
    return error('grant_unauthenticated', 401)
  const job = installer.jobs.find(candidate => candidate.id === claims.job)
  if (!job) return error('job_not_declared', 400)
  const scopes = [...new Set(claims.scope.split(' '))]
  // Never wider than the scopes this tool declares for the job.
  if (scopes.some(scope => !job.scopes.includes(scope))) return error('scope_not_declared', 403, { job: job.id, declared: job.scopes })
  const sponsor = await activeSponsor(rt)
  if (!sponsor) return error('sponsor_unavailable', 503)
  const agentId = installerAgentId(claims.agent.id), id = crypto.randomUUID(), token = `rerg_${hex(crypto.getRandomValues(new Uint8Array(32)))}`
  const issuedAt = Math.floor(rt.now()), expiresAt = issuedAt + (claims.expires_in as number) * 1000
  const db = rt.options.db
  if (await db.prepare('SELECT 1 FROM agent_door_installer_grants WHERE request_jti=?').bind(claims.jti).first()) return error('grant_request_replayed', 409)
  const revokedAgent = 'EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND (revoked=1 OR sponsor<>?))'
  // One live grant per agent and job: a new grant supersedes the last. An owner's revocation of the agent sticks.
  const results = await db.batch([
    db.prepare(`UPDATE agent_door_installer_grants SET revoked_at=?,revoked_by='superseded' WHERE agent=? AND job=? AND revoked_at IS NULL AND NOT ${revokedAgent}
      AND NOT EXISTS(SELECT 1 FROM agent_door_installer_grants WHERE request_jti=?)`)
      .bind(issuedAt, agentId, job.id, agentId, sponsor.id, claims.jti),
    db.prepare(`INSERT INTO agent_door_installer_grants(id,token_hash,request_jti,kid,agent,agent_name,job,scopes,sponsor,issued_at,expires_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE NOT ${revokedAgent} ON CONFLICT(request_jti) DO NOTHING`)
      .bind(id, await digest(token), claims.jti, String(header?.kid ?? ''), agentId, claims.agent.name.trim(), job.id, JSON.stringify(scopes), sponsor.id, issuedAt, expiresAt, agentId, sponsor.id),
  ])
  if (!results[1]!.meta.changes) {
    if (await db.prepare('SELECT 1 FROM agent_door_installer_grants WHERE request_jti=? AND id<>?').bind(claims.jti, id).first()) return error('grant_request_replayed', 409)
    const agent = await db.prepare('SELECT revoked FROM agent_door_agents WHERE id=?').bind(agentId).first<{ revoked: number }>()
    // An agent acts for one sponsor for life; after the sponsor changes, mint under a new agent id.
    return agent?.revoked ? error('agent_revoked', 403) : error('sponsor_changed', 409)
  }
  const principal: Principal = { person: sponsor, source: 'local', agent: { id: agentId, name: claims.agent.name.trim(), specialist: job.specialist ?? null }, scopes, clientId: `installer-grant:${id}` }
  const row = newAudit(rt, principal, 'agent-door.grants.issue', 'mcp', null)
  row.resource = { kind: 'agent-grant', id }
  row.classes = [{ class: 'access', facts: { measure: 1, direction: 'widens' } }]
  row.decision = 'installer'; row.outcome = 'done'
  await audit(rt, row)
  return json({ grant: { id, agent: { id: agentId, name: principal.agent.name }, job: job.id, scopes, sponsor: { id: sponsor.id, name: sponsor.name }, issued_at: new Date(issuedAt).toISOString(), expires_at: new Date(expiresAt).toISOString(), token } }, 201)
}

type GrantState = 'active' | 'revoked' | 'superseded' | 'expired' | 'key_withdrawn' | 'job_withdrawn' | 'sponsor_changed'
const grantColumns = `g.*,COALESCE(a.revoked,0) AS agent_revoked,a.sponsor AS agent_sponsor`
const grantJoin = 'agent_door_installer_grants g LEFT JOIN agent_door_agents a ON a.id=g.agent'

/** One predicate for admission and for the owner's list: a grant admits only while every authority it rests on holds. */
function grantState(options: AgentDoorOptions, row: GrantRow & { agent_revoked: number; agent_sponsor: string | null }, sponsor: string | null, now: number): GrantState {
  const installer = options.installer!
  if (row.agent_revoked || row.revoked_by === 'owner') return 'revoked'
  if (row.revoked_at !== null) return 'superseded'
  if (row.expires_at <= now) return 'expired'
  // The deployer withdraws install authority by removing a kid from the ring: what that key minted ends with it.
  if (!installer.keys || !Object.prototype.hasOwnProperty.call(installer.keys, row.kid)) return 'key_withdrawn'
  if (!installer.jobs.some(job => job.id === row.job)) return 'job_withdrawn'
  if ((row.agent_sponsor !== null && row.agent_sponsor !== row.sponsor) || sponsor !== row.sponsor) return 'sponsor_changed'
  return 'active'
}
async function currentSponsorId(options: AgentDoorOptions): Promise<string | null> {
  const sponsor = await options.installer!.sponsor()
  return sponsor?.active ? sponsor.id : null
}

/** A live installer grant's principal, narrowed to the job's current declaration. Never falls through to other credentials. */
export async function installerPrincipal(options: AgentDoorOptions, token: string): Promise<Principal | null> {
  const installer = options.installer
  if (!installer || !INSTALLER_TOKEN.test(token)) return null
  const grant = await options.db.prepare(`SELECT ${grantColumns} FROM ${grantJoin} WHERE g.token_hash=?`).bind(await digest(token))
    .first<GrantRow & { agent_revoked: number; agent_sponsor: string | null }>()
  if (!grant || grantState(options, grant, await currentSponsorId(options), (options.now ?? Date.now)()) !== 'active') return null
  const job = installer.jobs.find(candidate => candidate.id === grant.job)!
  const person = await options.people.person(grant.sponsor)
  if (!person?.active) return null
  return { person, source: 'local', agent: { id: grant.agent, name: grant.agent_name, specialist: job.specialist ?? null },
    scopes: (JSON.parse(grant.scopes) as string[]).filter(scope => job.scopes.includes(scope)), clientId: `installer-grant:${grant.id}` }
}

/** The owner's list: every installer grant, live or ended, without its secret, in admission's own terms. */
export async function installerGrants(rt: Runtime) {
  if (!rt.options.installer) return []
  const now = rt.now(), sponsor = await currentSponsorId(rt.options)
  const rows = (await rt.options.db.prepare(`SELECT ${grantColumns} FROM ${grantJoin} ORDER BY g.issued_at DESC,g.rowid DESC LIMIT 200`)
    .all<GrantRow & { agent_revoked: number; agent_sponsor: string | null }>()).results
  return rows.map(row => ({
    id: row.id, agent: { id: row.agent, name: row.agent_name }, job: row.job, scopes: JSON.parse(row.scopes) as string[], sponsor: row.sponsor,
    issued_at: new Date(row.issued_at).toISOString(), expires_at: new Date(row.expires_at).toISOString(), state: grantState(rt.options, row, sponsor, now),
  }))
}

/** Owner revocation of an agent also ends every installer grant it holds. */
export function revokeInstallerGrants(rt: Runtime, agentId: string, by: Person) {
  return rt.options.db.prepare("UPDATE agent_door_installer_grants SET revoked_at=?,revoked_by='owner',revoked_person=? WHERE agent=? AND revoked_at IS NULL").bind(Math.floor(rt.now()), by.id, agentId)
}

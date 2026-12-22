import { tokenRevoked } from '../agent-access-revocation/index.ts'
import { businessRunning } from './business-state.ts'
import { CATALOGUE } from './policy/catalogue.ts'
import { document_sha256 } from './policy/document.ts'
import type { AgentDoorOptions, PolicyState, Principal } from './types.ts'
import { INSTALLER_TOKEN, installerPrincipal } from './installer-grants.ts'
import { BEARER_MAX_LIFETIME_SECONDS, IAT_SKEW_SECONDS, SHORT_BEARER_SECONDS, issuedBeforePolicy } from './bearer-lifetime.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const nonempty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

function decode(segment: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Invalid encoding')
  const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/'))
  const canonical = btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
  if (canonical !== segment) throw new Error('Invalid encoding')
  return Uint8Array.from(binary, character => character.charCodeAt(0))
}

function json(segment: string): unknown {
  return JSON.parse(decoder.decode(decode(segment)))
}

/** A recognizable Business header must never fall through to local credentials. */
export function isBusinessCredential(token: string): boolean {
  try {
    const segment = token.split('.')[0] ?? ''
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(segment)) return false
    const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/'))
    return record(JSON.parse(decoder.decode(Uint8Array.from(binary, character => character.charCodeAt(0)))))
  } catch {
    return false
  }
}

/** ES256 uses the fixed-width IEEE P1363 signature accepted by Web Crypto. */
export async function verifyJws(
  token: string,
  typ: string,
  publicKeys: Record<string, JsonWebKey>,
): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string]
    const header = json(encodedHeader)
    if (!record(header) || Object.keys(header).length !== 3 || header.alg !== 'ES256' ||
      header.typ !== typ || !nonempty(header.kid) ||
      !Object.prototype.hasOwnProperty.call(publicKeys, header.kid)) return null
    const jwk = publicKeys[header.kid]
    if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || jwk.d !== undefined) return null
    const signature = decode(encodedSignature)
    if (signature.byteLength !== 64) return null
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key, signature,
      encoder.encode(`${encodedHeader}.${encodedPayload}`),
    )
    if (!verified) return null
    const claims = json(encodedPayload)
    return record(claims) ? claims : null
  } catch {
    return null
  }
}

/** Private admission evidence. Never retain the signed assertion or its header. */
export interface BusinessAuthority {
  issuer: string; origin: string; installation: string; business: string; subject: string; tokenId: string; exp: number
}

export interface Admission extends Pick<PolicyState, 'seq' | 'revision' | 'document'> {
  businessAuthority?: BusinessAuthority
  policyBehind?: boolean
}

// Only an envelope can install policy. A signed access grant can require a
// minimum sequence, including for changes that leave the revision untouched.
async function checkPolicy(value: unknown, installation: string, admission: Admission): Promise<boolean> {
  if (!record(value) || value.installation_id !== installation || value.receiver !== undefined || admission.seq === null) return false
  const { seq, revision, catalogue, document_sha256: digest } = value
  if (revision === null) {
    if (catalogue !== null || digest !== null) return false
    // Platform's LEFT JOIN returns all nulls before the first control row.
    if (seq === null) return true
  } else if (!Number.isSafeInteger(revision) || Number(revision) < 1 || catalogue !== CATALOGUE ||
    typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) return false
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return false
  if (seq === admission.seq) {
    return revision === admission.revision &&
      digest === (admission.document ? await document_sha256(admission.document) : null)
  }
  admission.policyBehind = seq > admission.seq
  return true
}

export async function authenticate(
  options: AgentDoorOptions,
  request: Request,
  business: string | null,
  admission: Admission,
): Promise<Principal | null> {
  try {
    const authorization = request.headers.get('authorization')
    const bearer = authorization?.match(/^Bearer[ \t]+([^\s]+)/i)?.[1]
    if (bearer && isBusinessCredential(bearer)) {
      if (!options.trust || !/^Bearer[ \t]+[^\s]+$/i.test(authorization!)) return null
      // A stopped Business admits no token, whoever its subject is.
      if (!await businessRunning(options.people)) return null
      const claims = await verifyJws(bearer, 'at+jwt', options.trust.publicKeys)
      const now = (options.now ?? Date.now)() / 1000
      if (!claims || claims.iss !== options.trust.issuer || claims.aud !== `${options.origin}/mcp` ||
        !nonempty(claims.sub) || !nonempty(claims.email) ||
        claims.email !== claims.email.trim().toLowerCase() ||
        !record(claims.act) || !nonempty(claims.act.sub) || !nonempty(claims.act.name) ||
        (claims.act.specialist !== undefined && claims.act.specialist !== null && !nonempty(claims.act.specialist)) ||
        !nonempty(claims.client_id) || !nonempty(claims.business) || !nonempty(claims.jti) ||
        // Until a signed policy envelope binds this installation's Business, no Business token is admitted.
        business === null || claims.business !== business || typeof claims.scope !== 'string' ||
        (claims.scope !== '' && !/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(claims.scope)) ||
        !Number.isFinite(now) || typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) ||
        typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.iat > now + IAT_SKEW_SECONDS ||
        claims.exp <= now || claims.exp <= claims.iat || claims.exp - claims.iat > BEARER_MAX_LIFETIME_SECONDS) return null
      if (!nonempty(claims.consent)) return null
      if (claims.exp - claims.iat > SHORT_BEARER_SECONDS && await issuedBeforePolicy(options, admission.seq, claims.iat)) return null
      const person = await options.people.sponsor({ sub: claims.sub })
      // A token outlives no change of address: its email must still be the subject's current native email.
      if (!person?.active || person.email.trim().toLowerCase() !== claims.email) return null
      if (await tokenRevoked(options, claims.business, claims.jti, claims.exp)) return null
      // Legacy signed credentials can omit the entire policy claim.
      if (claims.policy !== undefined && (claims.seed !== options.seed ||
        !await checkPolicy(claims.policy, options.trust.installationId, admission))) return null
      admission.businessAuthority = {
        issuer: options.trust.issuer, origin: options.origin, installation: options.trust.installationId,
        business: claims.business, subject: claims.sub, tokenId: claims.jti, exp: claims.exp,
      }
      return {
        person, source: 'business',
        agent: { id: claims.act.sub, name: claims.act.name, specialist: claims.act.specialist as string | null | undefined },
        scopes: claims.scope === '' ? [] : claims.scope.split(' '), clientId: claims.client_id, consent: claims.consent,
      }
    }
    // An installer grant token is answered only by its own table, never by the seed's credentials.
    if (bearer && INSTALLER_TOKEN.test(bearer)) return /^Bearer[ \t]+[^\s]+$/i.test(authorization!) ? await installerPrincipal(options, bearer) : null
    const local = await options.localCredentials?.(request)
    if (!local || !nonempty(local.sponsor.id) || !nonempty(local.agent.id) || !nonempty(local.agent.name) ||
      (local.agent.specialist !== undefined && local.agent.specialist !== null && !nonempty(local.agent.specialist)) ||
      (local.clientId !== undefined && !nonempty(local.clientId)) ||
      !Array.isArray(local.scopes) || !local.scopes.every(nonempty)) return null
    const person = await options.people.person(local.sponsor.id)
    if (!person?.active) return null
    return { person, source: 'local', agent: local.agent, scopes: local.scopes, clientId: local.clientId }
  } catch {
    return null
  }
}

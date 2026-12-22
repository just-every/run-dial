import { verifyJws } from '../agent-door/credentials.ts'
import { error, json } from '../agent-door/errors.ts'
import type { AgentDoorOptions, Runtime } from '../agent-door/types.ts'

export const ACCESS_REVOCATION_PATH = '/api/rer/agent-access/revoke'
const commandType = 'rer-agent-access-revocation+jwt'
const maxCommandBytes = 16384
// A request can wait 30 days for a person, long after the bearer that asked has expired. Retiring that bearer still ends it.
const heldSeconds = 31 * 86400
const second = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
const id = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,256}$/.test(value)

async function commandBody(request: Request): Promise<string | null> {
  if (!request.body || Number(request.headers.get('content-length')) > maxCommandBytes) return null
  const reader = request.body.getReader()
  const bytes = new Uint8Array(maxCommandBytes)
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.length > maxCommandBytes) {
        await reader.cancel()
        return null
      }
      bytes.set(value, length)
      length += value.length
    }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
    return body && Object.keys(body).join() === 'revocation' && typeof body.revocation === 'string' ? body.revocation : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export async function revokeAccess(rt: Runtime, request: Request): Promise<Response> {
  const { db, trust, origin } = rt.options
  if (!trust) return error('not_found', 404)
  if (request.method !== 'POST') return error('method_not_allowed', 405)
  if (trust.appOrigin !== origin || new URL(request.url).origin !== origin) return error('origin_refused', 403)
  const token = await commandBody(request)
  if (!token) return error('revocation_invalid')
  const claims = await verifyJws(token, commandType, trust.publicKeys)
  const now = Math.floor(rt.now() / 1000)
  if (!claims || Object.keys(claims).length !== 8 || claims.iss !== trust.issuer || claims.aud !== origin ||
    claims.installation_id !== trust.installationId || !id(claims.business) || !id(claims.token_id) ||
    !second(now) || !second(claims.iat) || !second(claims.exp) || !second(claims.token_exp) ||
    claims.iat > now + 30 || claims.exp <= now || claims.exp <= claims.iat || claims.exp - claims.iat > 300 ||
    claims.token_exp <= now - heldSeconds || claims.token_exp > claims.iat + 86400 + 30) {
    return error('revocation_invalid', 403)
  }

  // Bind the write to the policy at commit. Replays acknowledge only the original expiry.
  // The insert closes the requests this bearer opened, and the row stays as long as one of them could still run.
  const { business, installation_id, token_id, token_exp } = claims
  const [write] = await db.batch([
    db.prepare(`INSERT INTO agent_door_access_revocations (issuer,origin,business,installation_id,token_id,token_exp)
      SELECT ?,?,?,?,?,? FROM agent_door_state WHERE id=1 AND json_extract(envelope,'$.iss')=?
        AND json_extract(envelope,'$.aud')=? AND json_extract(envelope,'$.business')=? AND json_extract(envelope,'$.sub')=?
      ON CONFLICT (issuer,origin,business,installation_id,token_id) DO UPDATE SET token_exp=excluded.token_exp
        WHERE agent_door_access_revocations.token_exp=excluded.token_exp RETURNING 1`)
      .bind(trust.issuer, origin, business, installation_id, token_id, token_exp, trust.issuer, origin, business, installation_id),
    db.prepare('DELETE FROM agent_door_access_revocations WHERE token_exp<=?').bind(now - heldSeconds),
  ])
  // D1 counts trigger writes too. Only the matching retirement returns a row.
  if (write?.results.length !== 1) return error('revocation_mismatch', 409)
  return json({ business, installation_id, token_id, revoked: true })
}

/** Exact verified tuple for admission and saved approval writes. */
export const tokenRevocationSql = `SELECT 1 FROM agent_door_access_revocations
  WHERE issuer=? AND origin=? AND business=? AND installation_id=? AND token_id=? AND token_exp=?`

/** Called only after the Business bearer and its claims have been verified. */
export async function tokenRevoked(options: AgentDoorOptions, business: string, tokenId: string, expires: number) {
  const { db, trust, origin } = options
  if (!trust) return true
  const row = await db.prepare(tokenRevocationSql)
    .bind(trust.issuer, origin, business, trust.installationId, tokenId, expires).first()
  return row !== null
}

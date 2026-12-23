import { verifyJws } from './credentials.ts'
import { error, json, ToolRefusal } from './errors.ts'
import { pullBody } from './relay.ts'
import type { Runtime } from './types.ts'

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
/** The Business shows any tool's requests and lasting yeses in the tool's own words. Unsigned: it grants nothing and only picks the answer's form. */
export const describes = (request: Request) => request.headers.get('Rer-Business-Today') === 'v1'

/** One read the Business signs for this installation, answered from the tool's own records. It lives a minute and changes nothing. */
export async function answerPull<K extends string>(rt: Runtime, request: Request, read: { type: string; name: string; claims: readonly K[]
  answer(claims: Record<K, string>): Promise<Record<string, unknown> | null> }): Promise<Response> {
  const { trust, origin } = rt.options, unavailable = `${read.name}_unavailable`
  if (!trust) return error('not_found', 404)
  if (request.method !== 'POST') return json({ code: 'method_not_allowed' }, 405, { allow: 'POST' })
  const url = new URL(request.url)
  if (url.origin !== origin || origin !== trust.appOrigin || url.search) return error('not_found', 404)
  const pull = await pullBody(request)
  if (pull === null) return error(`${read.name}_read_invalid`)
  const value = await verifyJws(pull, read.type, trust.publicKeys), names = ['v', 'iss', 'aud', 'sub', 'jti', 'iat', 'exp', ...read.claims]
  const now = rt.now() / 1000, iat = value?.iat, exp = value?.exp
  if (!value || Object.keys(value).length !== names.length || names.some(key => !Object.hasOwn(value, key)) || value.v !== 1 || value.iss !== trust.issuer ||
    value.aud !== trust.appOrigin || value.sub !== trust.installationId || !nonempty(value.jti) || read.claims.some(key => !nonempty(value[key])) ||
    !Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || !Number.isFinite(now) || Number(iat) > now + 30 || now >= Number(exp) ||
    Number(exp) <= Number(iat) || Number(exp) - Number(iat) > 60) return error(`${read.name}_read_unauthenticated`, 401)
  try {
    const answer = await read.answer(value as Record<K, string>)
    return answer && rt.now() / 1000 < Number(exp) ? json({ v: 1, jti: value.jti, ...answer }) : error(unavailable, 404)
  } catch (cause) { return error(unavailable, cause instanceof ToolRefusal ? 404 : 503) }
}

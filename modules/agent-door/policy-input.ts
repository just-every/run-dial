import { verifyJws } from './credentials.ts'
import { DocumentInvalid, object } from './policy/document.ts'
import type { Trust } from './types.ts'

const decoder = new TextDecoder('utf-8', { fatal: true })

// Compare digits and decimal position separately. Never expand an exponent
// or infer the original decimal from the rounded Number.
function exactInteger(token: string): boolean {
  const value: number = JSON.parse(token)
  if (!Number.isSafeInteger(value) || value < 0) return false
  const [mantissa, exponent = '0'] = token.split(/[eE]/)
  const [whole, fraction = ''] = mantissa.split('.')
  const digits = (whole + fraction).replace(/^-?0*/, '')
  if (!digits) return value === 0
  const integer = String(value)
  return value > 0 && digits.length + Number(exponent) - fraction.length === integer.length &&
    digits.padEnd(integer.length, '0') === integer.padEnd(digits.length, '0')
}

// JSON.parse has already checked the grammar. Walk the original tokens in
// wire order, including keys that JSON.parse would silently overwrite.
function checkSource(source: string) {
  const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s",:{}\[\]]+/g)
  function next() {
    const token = tokens.next().value?.[0]
    if (!token) throw new SyntaxError()
    return token
  }
  function visit(token: string, path: string) {
    if (token === '{') {
      const keys = new Set<string>()
      for (let name = next(); name !== '}'; name = next()) {
        const key: string = JSON.parse(name)
        const field = path ? path + '.' + key : key === 'document' ? '$' : ''
        if (keys.has(key)) {
          if (field) throw new DocumentInvalid(field)
          throw new SyntaxError()
        }
        keys.add(key)
        visit(next(), field)
      }
    } else if (token === '[') {
      let i = 0
      for (let item = next(); item !== ']'; item = next()) visit(item, path && `${path}[${i++}]`)
    } else if (path && /^[-0-9]/.test(token) && !exactInteger(token)) {
      // The only numbers in a policy document are integer limits.
      throw new DocumentInvalid(path)
    }
  }
  visit(next(), '')
  if (!tokens.next().done) throw new SyntaxError()
}

export async function policyBody(request: Request) {
  const source = decoder.decode(await request.arrayBuffer())
  const body = object(JSON.parse(source), '$')
  checkSource(source)
  return body
}

export async function verifiedPolicy(compact: string, type: 'rer-agent-policy+jwt' | 'rer-agent-policy-revision+jwt', trust: Trust) {
  const claims = await verifyJws(compact, type, trust.publicKeys)
  if (!claims) return null
  // The verifier authenticated these exact segments and parsed both JSON
  // objects. Inspect their source without rewriting the signed input.
  for (const segment of compact.split('.').slice(0, 2)) {
    const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/'))
    checkSource(decoder.decode(Uint8Array.from(binary, c => c.charCodeAt(0))))
  }
  return claims
}

import type { JsonSchema } from './types.ts'

// Words for what a schema expects. They come from the schema, which tools/list
// already publishes, and from field names, never from a caller's values.
type Node = Record<string, unknown>
const object = (value: unknown): value is Node => value !== null && typeof value === 'object' && !Array.isArray(value)
const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)

export function reference(root: JsonSchema, ref: string): JsonSchema | undefined {
  if (ref === '#') return root
  if (!ref.startsWith('#/$defs/')) return undefined
  let node: unknown = root
  for (const part of ref.slice(2).split('/')) {
    if (/~(?:[^01]|$)/.test(part)) return undefined
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!object(node) || !owns(node, key)) return undefined
    node = node[key]
  }
  return typeof node === 'boolean' || object(node) ? node : undefined
}

export const count = (value: unknown, unit: string) => `${value} ${unit}${value === 1 ? '' : 's'}`
export const listed = (names: string[], max = 30) => names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more in tools/list`
export const literal = (value: unknown) => { const text = JSON.stringify(value); return text.length <= 80 ? text : `${text.slice(0, 80)}...` }
export const choices = (options: unknown[]) => options.length === 1 ? literal(options[0])
  : `one of ${options.slice(0, 20).map(literal).join(', ')}${options.length > 20 ? ` or ${options.length - 20} more in tools/list` : ''}`

/** A name the caller chose can itself hold private text, so only a short plain identifier is repeated. */
export const nameable = (name: string) => /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(name)
/** Caller-chosen names an answer can repeat, and how many it leaves out. */
export function shownNames(names: string[], max = 8): { arguments: string[]; more?: number } {
  const shown = names.filter(nameable).slice(0, max)
  return { arguments: shown, ...(names.length > shown.length ? { more: names.length - shown.length } : {}) }
}
export const named = ({ arguments: shown, more }: { arguments: string[]; more?: number }) =>
  `${shown.join(', ')}${more ? `${shown.length ? ' and ' : ''}${more} ${shown.length ? 'more' : more === 1 ? 'unlisted name' : 'unlisted names'}` : ''}`

export const typesOf = (node: Node) => (Array.isArray(node.type) ? node.type : [node.type]) as string[]
const typeWords: Record<string, string> = { object: 'an object', array: 'a list', string: 'a string', number: 'a number', integer: 'a whole number', boolean: 'true or false', null: 'null' }
export const typeName = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'an object' : `a ${typeof value}`
const formatWords: Record<string, string> = {
  'date-time': 'a date and time with its zone, such as 2026-01-31T09:00:00Z', date: 'a date such as 2026-01-31', time: 'a time with its zone, such as 09:00:00Z',
  email: 'an email address', uuid: 'a UUID', uri: 'a full URI with its scheme, such as https://example.com/page', 'uri-reference': 'a URI or a relative path',
  hostname: 'a host name', ipv4: 'an IPv4 address', ipv6: 'an IPv6 address', regex: 'a regular expression',
}
export const formatName = (name: string) => formatWords[name] ?? `a ${name}`
export const patternName = (pattern: string) => `text matching the pattern ${pattern.length <= 120 ? pattern : 'in the schema'}`
export const closedObject = (declared: string[], extra: string[]) =>
  `an object with ${declared.length ? `only these fields: ${listed(declared)}` : 'no fields'} (it does not take ${named(shownNames(extra))})`

/** A field declared only to refuse it: `not: {}` admits no value. */
export const forbidden = (node: unknown) => object(node) && object(node.not) && Object.keys(node.not).length === 0
/** The names a tool takes, without the ones it declares only to refuse. */
export const taken = (schema: Node) => Object.entries(object(schema.properties) ? schema.properties : {}).filter(([, node]) => !forbidden(node)).map(([name]) => name)

/** A short noun phrase for what a schema takes. `depth` bounds references, lists and unions. */
export function describeSchema(root: JsonSchema, node: JsonSchema | undefined, depth = 0): string {
  const any = 'a value its schema allows'
  if (!object(node) || depth > 3) return any
  if (owns(node, 'const')) return literal(node.const)
  if (Array.isArray(node.enum)) return choices(node.enum)
  if (typeof node.$ref === 'string') return describeSchema(root, reference(root, node.$ref), depth + 1)
  if (object(node.properties) || Array.isArray(node.required)) return fields(root, node)
  const options = node.anyOf ?? node.oneOf
  if (Array.isArray(options)) return forms(root, options, depth + 1)
  if (Array.isArray(node.allOf) && node.allOf.length === 1) return describeSchema(root, node.allOf[0], depth + 1)
  if (node.type === undefined) return any
  return typesOf(node).map(type => type === 'string' && typeof node.format === 'string' ? formatName(node.format)
    : type === 'array' && object(node.items) ? `a list, each item ${describeSchema(root, node.items, depth + 1)}` : typeWords[type]).join(' or ')
}

/** An object by its fields: the required ones, with any fixed value, then the optional ones. */
function fields(root: JsonSchema, node: Node): string {
  const properties = object(node.properties) ? node.properties : {}, required = Array.isArray(node.required) ? node.required as string[] : []
  const name = (key: string) => {
    let property: unknown = owns(properties, key) ? properties[key] : undefined
    if (object(property) && typeof property.$ref === 'string') property = reference(root, property.$ref)
    return object(property) && owns(property, 'const') ? `${key} ${literal(property.const)}` : key
  }
  const optional = Object.keys(properties).filter(key => !required.includes(key))
  return `an object${required.length ? ` with ${listed(required.map(name), 12)}` : ''}${optional.length ? ` (optional: ${listed(optional.map(name), 12)})` : ''}`
}

export const forms = (root: JsonSchema, options: JsonSchema[], depth = 0): string => options.length === 1 ? describeSchema(root, options[0], depth)
  : `one of ${options.length} forms: ${options.slice(0, 6).map((option, index) => `(${index + 1}) ${describeSchema(root, option, depth)}`).join('; ')}${options.length > 6 ? `; and ${options.length - 6} more in tools/list` : ''}`

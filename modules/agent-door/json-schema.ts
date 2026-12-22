import type { JsonSchema, SchemaProblem } from './types.ts'
import { choices, closedObject, count, describeSchema, forbidden, formatName, forms, literal, nameable, patternName, reference, typeName, typesOf } from './schema-words.ts'

type ObjectSchema = Record<string, unknown>
const object = (value: unknown): value is ObjectSchema =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)
const types = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const formats = new Set(['date-time', 'date', 'time', 'email', 'uuid', 'uri', 'uri-reference', 'hostname', 'ipv4', 'ipv6', 'regex'])
const annotations = new Set(['title', 'description', '$comment', '$schema', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly'])
const keywords = new Set([
  ...annotations, '$defs', '$ref', 'type', 'properties', 'patternProperties', 'required', 'additionalProperties',
  'items', 'prefixItems', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties',
  'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'pattern', 'format', 'enum', 'const', 'oneOf', 'anyOf', 'allOf', 'not',
])
const natural = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
const regexValid = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  try { new RegExp(value, 'u'); return true } catch { return false }
}

function jsonValue(value: unknown, visiting = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value !== 'object' || visiting.has(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return false
  visiting.add(value)
  const valid = Array.isArray(value)
    ? value.every(item => jsonValue(item, visiting)) && Object.keys(value).length === value.length
    : Object.values(value).every(item => jsonValue(item, visiting))
  visiting.delete(value)
  return valid
}

/** Unsupported assertion keywords and formats are rejected at registration. */
export function schemaValid(schema: unknown): schema is JsonSchema {
  const seen = new Set<object>()
  const check = (node: unknown): node is JsonSchema => {
    if (typeof node === 'boolean') return true
    if (!object(node)) return false
    if (seen.has(node)) return true
    seen.add(node)
    for (const [key, value] of Object.entries(node)) {
      if (!keywords.has(key)) return false
      if (['title', 'description', '$comment', '$schema', '$ref'].includes(key) && typeof value !== 'string') return false
      if (['deprecated', 'readOnly', 'writeOnly', 'uniqueItems'].includes(key) && typeof value !== 'boolean') return false
      if (key === 'examples' && (!Array.isArray(value) || !jsonValue(value))) return false
      if (['default', 'const'].includes(key) && !jsonValue(value)) return false
      if (key === 'type') {
        const entries = Array.isArray(value) ? value : [value]
        if (!entries.length || new Set(entries).size !== entries.length || entries.some(item => typeof item !== 'string' || !types.has(item))) return false
      }
      if (['$defs', 'properties', 'patternProperties'].includes(key)) {
        if (!object(value) || Object.entries(value).some(([name, item]) =>
          (key === 'patternProperties' && !regexValid(name)) || !check(item))) return false
      }
      if (['additionalProperties', 'items', 'not'].includes(key) && !check(value)) return false
      if (['prefixItems', 'oneOf', 'anyOf', 'allOf'].includes(key)) {
        if (!Array.isArray(value) || !value.length || !value.every(check)) return false
      }
      if (key === 'required' && (!Array.isArray(value) || value.some(item => typeof item !== 'string') || new Set(value).size !== value.length)) return false
      if (['minItems', 'maxItems', 'minLength', 'maxLength', 'minProperties', 'maxProperties'].includes(key) && !natural(value)) return false
      if (['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'].includes(key) && !finite(value)) return false
      if (key === 'multipleOf' && (value as number) <= 0) return false
      if (key === 'pattern' && !regexValid(value)) return false
      if (key === 'format' && (typeof value !== 'string' || !formats.has(value))) return false
      if (key === 'enum' && (!Array.isArray(value) || !value.length || !jsonValue(value) || value.some((item, index) => value.slice(0, index).some(other => equal(item, other))))) return false
    }
    if ('$ref' in node) {
      const target = reference(schema as JsonSchema, node.$ref as string)
      if (target === undefined || !check(target)) return false
    }
    return true
  }
  try { return jsonValue(schema) && check(schema) } catch { return false }
}

// Unicode characters, counted without a copy: an array of them is many times the size of a file.
function characters(text: string): number {
  let count = text.length
  for (let at = 1; at < text.length; at++) {
    if ((text.charCodeAt(at) & 0xfc00) === 0xdc00 && (text.charCodeAt(at - 1) & 0xfc00) === 0xd800) { count--; at++ }
  }
  return count
}

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, index) => equal(item, right[index]))
  if (object(left) && object(right)) return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => owns(right, key) && equal(left[key], right[key]))
  return false
}

/** The only form of a union this value can be meant as, by its type and fixed fields; undefined when that would be a guess. */
function onlyForm(root: JsonSchema, options: JsonSchema[], item: unknown): JsonSchema | undefined {
  const target = (node: unknown, hops = 0): unknown => object(node) && typeof node.$ref === 'string' && hops < 8 ? target(reference(root, node.$ref), hops + 1) : node
  const excludes = (node: unknown, entry: unknown) => object(node) && (node.type !== undefined && !typesOf(node).some(type => hasType(entry, type))
    || owns(node, 'const') && !equal(node.const, entry) || Array.isArray(node.enum) && !node.enum.some(option => equal(option, entry)))
  const possible = options.filter(option => {
    const node = target(option)
    if (!object(node)) return node !== false
    if (excludes(node, item)) return false
    const properties = object(node.properties) ? node.properties : {}
    return !object(item) || !Object.keys(item).some(key => {
      const property = owns(properties, key) ? target(properties[key]) : undefined
      return object(property) && (owns(property, 'const') || Array.isArray(property.enum)) && excludes(property, item[key])
    })
  })
  return possible.length === 1 ? possible[0] : undefined
}

function hasType(value: unknown, type: string): boolean {
  switch (type) {
    case 'null': return value === null
    case 'object': return object(value)
    case 'array': return Array.isArray(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    default: return typeof value === type
  }
}

function date(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!
}
function time(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[zZ]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)
}
function format(value: string, name: string): boolean {
  switch (name) {
    case 'date': return date(value)
    case 'time': return time(value)
    case 'date-time': {
      const parts = value.split(/[tT]/)
      return parts.length === 2 && date(parts[0]!) && time(parts[1]!)
    }
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    case 'uuid': return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    case 'hostname': return value.length <= 253 && value.replace(/\.$/, '').split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    case 'ipv4': return /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value) && value.split('.').every(part => Number(part) <= 255)
    case 'ipv6': try { return value.includes(':') && new URL(`http://[${value}]/`).hostname.startsWith('[') } catch { return false }
    case 'regex': return regexValid(value)
    case 'uri': try { return !/[\s<>]/.test(value) && /^[a-z][a-z0-9+.-]*:/i.test(value) && !!new URL(value) } catch { return false }
    case 'uri-reference': try { return !/[\s<>]/.test(value) && !!new URL(value, 'https://schema.invalid/') } catch { return false }
    default: return false
  }
}

interface Report { full: boolean; add(problem: SchemaProblem): void }

export const validateSchema = (schema: JsonSchema, value: unknown): boolean => checkSchema(schema, value)

/** What to correct, found by the same check that refuses the value. Values are never repeated. */
export function schemaProblems(schema: JsonSchema, value: unknown, limit = 6): { problems: SchemaProblem[]; more: boolean } {
  const found = new Map<string, SchemaProblem>()
  const add = (problem: SchemaProblem) => { found.set(`${problem.field} ${problem.expected}`, problem) }
  if (object(value)) for (const key of Object.keys(value)) if (!jsonValue(value[key])) add({ field: nameable(key) ? key : '', reason: 'invalid', expected: 'a JSON value' })
  if (!checkSchema(schema, value, { get full() { return found.size > limit }, add }) && !found.size) add({ field: '', reason: 'invalid', expected: 'a value that matches the schema' })
  return { problems: [...found.values()].slice(0, limit), more: found.size > limit }
}

function checkSchema(schema: JsonSchema, value: unknown, collect?: Report): boolean {
  if (!schemaValid(schema) || !jsonValue(value)) return false
  // Fail closed on reference cycles that do not consume a child instance.
  const active = new Map<JsonSchema, Set<unknown>>()
  // Without a report the first difference ends the check. With one, the check
  // goes on to the next difference until the report is full. Both fail alike.
  const check = (node: JsonSchema, item: unknown, report?: Report, path = ''): boolean => {
    let valid = true
    const fails = (expected: () => string, field = path, reason: SchemaProblem['reason'] = 'invalid') => {
      valid = false
      report?.add({ field, reason, expected: expected() })
      return !report || report.full
    }
    const failsIn = (child: JsonSchema, entry: unknown, field = path) => {
      if (check(child, entry, report, field)) return false
      valid = false
      return !report || report.full
    }
    if (typeof node === 'boolean') { if (!node) fails(() => 'left out'); return valid }
    let instances = active.get(node)
    if (instances?.has(item)) return false
    if (!instances) { instances = new Set(); active.set(node, instances) }
    instances.add(item)
    try {
      if (typeof node.$ref === 'string' && failsIn(reference(schema, node.$ref)!, item)) return false
      if (node.type !== undefined && !typesOf(node).some(type => hasType(item, type))) {
        fails(() => `${describeSchema(schema, { type: node.type, format: node.format })}, not ${typeName(item)}`)
        return false
      }
      if (owns(node, 'const') && !equal(item, node.const) && fails(() => literal(node.const))) return false
      if (Array.isArray(node.enum) && !node.enum.some(option => equal(option, item)) && fails(() => choices(node.enum as unknown[]))) return false
      if (Array.isArray(node.allOf)) for (const child of node.allOf) if (failsIn(child as JsonSchema, item)) return false
      for (const options of [node.anyOf, node.oneOf]) if (Array.isArray(options)) {
        const matches = options.filter(child => check(child as JsonSchema, item)).length
        if (matches === 1 || matches && options === node.anyOf) continue
        if (fails(() => `${forms(schema, options)}${matches ? ', and this matches more than one' : ''}`)) return false
        // Go into a form only when the value cannot be meant as another.
        const only = matches ? undefined : onlyForm(schema, options, item)
        if (only !== undefined && failsIn(only, item)) return false
      }
      if (node.not !== undefined && check(node.not as JsonSchema, item) && fails(() => forbidden(node) ? 'left out of this call' : `something other than ${describeSchema(schema, node.not as JsonSchema)}`)) return false
      if (typeof item === 'number') {
        if (typeof node.minimum === 'number' && item < node.minimum && fails(() => `at least ${node.minimum}`)) return false
        if (typeof node.maximum === 'number' && item > node.maximum && fails(() => `at most ${node.maximum}`)) return false
        if (typeof node.exclusiveMinimum === 'number' && item <= node.exclusiveMinimum && fails(() => `more than ${node.exclusiveMinimum}`)) return false
        if (typeof node.exclusiveMaximum === 'number' && item >= node.exclusiveMaximum && fails(() => `less than ${node.exclusiveMaximum}`)) return false
        if (typeof node.multipleOf === 'number') {
          const quotient = item / node.multipleOf
          if ((!Number.isFinite(quotient) || Math.abs(quotient - Math.round(quotient)) > Number.EPSILON * Math.max(1, Math.abs(quotient)) * 4)
            && fails(() => `a multiple of ${node.multipleOf}`)) return false
        }
      }
      if (typeof item === 'string') {
        const length = node.minLength === undefined && node.maxLength === undefined ? 0 : characters(item)
        if (typeof node.minLength === 'number' && length < node.minLength && fails(() => `at least ${count(node.minLength, 'character')} long`)) return false
        if (typeof node.maxLength === 'number' && length > node.maxLength && fails(() => `at most ${count(node.maxLength, 'character')} long`)) return false
        if (typeof node.pattern === 'string' && !new RegExp(node.pattern, 'u').test(item) && fails(() => patternName(node.pattern as string))) return false
        if (typeof node.format === 'string' && !format(item, node.format) && fails(() => formatName(node.format as string))) return false
      }
      if (Array.isArray(item)) {
        if (typeof node.minItems === 'number' && item.length < node.minItems && fails(() => `a list of at least ${count(node.minItems, 'item')}`)) return false
        if (typeof node.maxItems === 'number' && item.length > node.maxItems && fails(() => `a list of at most ${count(node.maxItems, 'item')}`)) return false
        if (node.uniqueItems === true && item.some((entry, index) => item.slice(0, index).some(other => equal(entry, other))) && fails(() => 'a list with no repeated items')) return false
        const prefix = Array.isArray(node.prefixItems) ? node.prefixItems as JsonSchema[] : []
        for (const [index, entry] of item.entries()) {
          const child = index < prefix.length ? prefix[index] : node.items as JsonSchema | undefined
          if (child !== undefined && failsIn(child, entry, report && `${path}[${index}]`)) return false
        }
      }
      if (object(item)) {
        const keys = Object.keys(item)
        const properties = object(node.properties) ? node.properties : {}
        const patterns = object(node.patternProperties) ? Object.entries(node.patternProperties) : []
        const at = (key: string, declared = owns(properties, key)) => report && `${path}${path && '.'}${declared || nameable(key) ? key : '(unlisted name)'}`
        if (Array.isArray(node.required)) for (const key of node.required as string[]) if (!owns(item, key)
          && fails(() => owns(properties, key) ? describeSchema(schema, properties[key] as JsonSchema) : 'included', at(key, true), 'missing')) return false
        if (typeof node.minProperties === 'number' && keys.length < node.minProperties && fails(() => `an object with at least ${count(node.minProperties, 'field')}`)) return false
        if (typeof node.maxProperties === 'number' && keys.length > node.maxProperties && fails(() => `an object with at most ${count(node.maxProperties, 'field')}`)) return false
        const extra: string[] = []
        for (const key of keys) {
          let covered = false
          if (owns(properties, key)) { covered = true; if (failsIn(properties[key] as JsonSchema, item[key], at(key))) return false }
          for (const [pattern, child] of patterns) if (new RegExp(pattern, 'u').test(key)) {
            covered = true
            if (failsIn(child as JsonSchema, item[key], at(key))) return false
          }
          if (covered || node.additionalProperties === undefined) continue
          if (node.additionalProperties !== false) { if (failsIn(node.additionalProperties as JsonSchema, item[key], at(key))) return false }
          else if (report) extra.push(key)
          else return false
        }
        if (extra.length) fails(() => closedObject(Object.keys(properties), extra))
      }
      return valid
    } finally { instances.delete(item) }
  }
  try { return check(schema, value, collect) } catch { return false }
}

import { schemaProblems, validateSchema } from './json-schema.ts'
import { listed, named, shownNames, taken } from './schema-words.ts'
import type { CallNotice, CallResult, JsonSchema, ToolDefinition } from './types.ts'

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const NOTICE = '_notice'

/** What an `invalid_arguments` refusal tells the caller: each place to correct and what the schema takes there. */
export function invalidArguments(tool: ToolDefinition, input: unknown, declared: Record<string, unknown>): Record<string, unknown> {
  if (!object(input) && input !== undefined) return { problems: [{ field: '', reason: 'invalid', expected: 'a JSON object, even when empty' }] }
  // A call that sent nothing has no object to check; an empty one shows what is missing.
  const { problems, more } = input === undefined && validateSchema(tool.inputSchema, {})
    ? { problems: [{ field: '', reason: 'invalid', expected: 'a JSON object, even when empty' }], more: false } : schemaProblems(tool.inputSchema, declared)
  const first = problems.find(problem => problem.field)
  return { ...(first ? { field: first.field, reason: first.reason } : {}), problems, ...(more ? { more_problems: true } : {}) }
}

/** The undeclared names a refusal can repeat, with the names the tool does take. */
export const undeclaredArguments = (tool: ToolDefinition, names: string[]) => ({ ...shownNames(names), accepts: taken(tool.inputSchema) })

/** Tells the caller, on an answer that went ahead or was refused for another reason, what the door left out of its call. */
export function ignoredArguments(tool: ToolDefinition, names: string[]): CallNotice {
  const shown = shownNames(names), accepts = taken(tool.inputSchema)
  return { ...shown, message: `${tool.name} does not take ${named(shown)}. ${names.length === 1 ? 'It is' : 'They are'} not reflected in this answer. ${
    accepts.length ? `The tool takes ${listed(accepts)}.${tool.readOnly ? ' If you meant one of these, call again with that name.' : ''}` : 'The tool takes no arguments.'}` }
}

/** Publish room for the notice in a closed result. Other shapes keep their schema and carry it in the text only. */
export function publishedOutput(schema: JsonSchema): JsonSchema {
  if (!object(schema) || schema.additionalProperties !== false || !object(schema.properties) || Object.hasOwn(schema.properties, NOTICE)) return schema
  return { ...schema, properties: { ...schema.properties, [NOTICE]: { type: 'string' } } }
}

/** A client may show its model only the structured result, so the notice goes there whenever the published schema has room. */
export function noticedResult(result: CallResult, tool: ToolDefinition | undefined): { value: unknown; text?: string } {
  if (!result.notice) return { value: result.result }
  if (tool && object(result.result) && !Object.hasOwn(result.result, NOTICE)) {
    const value = { [NOTICE]: result.notice.message, ...result.result }
    if (validateSchema(publishedOutput(tool.outputSchema), value)) return { value }
  }
  return { value: result.result, text: result.notice.message }
}

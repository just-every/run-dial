// Base's own module once the pinned rer carries it (modules/agent-door/outside.ts). Until then this is the same file.
import type { JsonSchemaObject, ToolContext, ToolDefinition } from '../../modules/agent-door/types.ts'

/** What people outside the company did in this tool, by ids and times alone. The company's starter reads it every few minutes and
 * wakes the agent for what waits. The contract, with what counts and what does not, is "People outside" in ADOPTING.md. */
export type OutsideEvent = {
  /** Names this event for good. Something new about the same record is a new event with an id of its own. */
  id: string
  /** wrote, signed_up, booked, changed, paid, asked_to_stop, or a plain word of the tool's own. */
  kind: string
  /** When the tool learnt of it (ISO, UTC). It must be listed within a day of this time. */
  at: string
  /** True when somebody in the company has to act. False when the tool has done all there is to do. */
  waits: boolean
  /** The read that shows it, ready to call. Its arguments are ids and times. */
  open: { tool: string; args: Record<string, string> }
}
/** The events from `since` on that still stand, oldest first, at most `limit`. */
export type OutsideRead = (query: { since: string; limit: number }, ctx: ToolContext) => Promise<OutsideEvent[]>

const PAGE = 100
const id = /^[\w.:-]{1,200}$/, kind = /^[a-z][a-z_]{0,31}$/
const instant = { type: 'string', format: 'date-time' }
const object = (properties: JsonSchemaObject['properties']): JsonSchemaObject => ({ type: 'object', properties, required: Object.keys(properties ?? {}), additionalProperties: false })

/** `<seed>.outside.list`: the same name, scope and shape in every tool. The tool supplies its query and the clauses it proves. */
export function outsideTool(seed: string, clauses: string[], read: OutsideRead): ToolDefinition {
  return {
    name: `${seed}.outside.list`, title: 'List what people outside did', scope: 'events:read', readOnly: true, classes: ['standard'], clauses,
    description: 'What people outside the company did here since a time: wrote, signed up, booked, changed, paid or asked to stop, oldest first. Ids and times only, never a person\'s words, name or address. waits is true when somebody in the company has to act. open is the read that shows it, which needs its own access. While more is true, read again with since set to the last at. Imports, spam, tests, the company\'s own people and agents, and what is already handled stay out.',
    inputSchema: object({ since: instant }),
    outputSchema: object({ more: { type: 'boolean' }, events: { type: 'array', items: object({ id: { type: 'string' }, kind: { type: 'string' }, at: instant,
      waits: { type: 'boolean' }, open: object({ tool: { type: 'string' }, args: { type: 'object' } }) }) } }),
    classify: () => [{ class: 'standard', facts: { measure: 1 } }],
    async run(args, ctx) {
      const found = await read({ since: new Date(String(args.since)).toISOString(), limit: PAGE + 1 }, ctx)
      // A name or an address in an id would leave the tool with it, so nothing that is not a plain id gets out.
      for (const event of found) {
        if (![event.id, event.open.tool, ...Object.values(event.open.args)].every(value => id.test(value)) || !kind.test(event.kind)) throw new TypeError('An outside event carries ids and times only')
      }
      const events = [...found].sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
      return { result: { events: events.slice(0, PAGE), more: events.length > PAGE } }
    },
  }
}

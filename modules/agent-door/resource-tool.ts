import type { ResourceContext, ResourceDefinition, Runtime, ToolContext, ToolDefinition } from './types.ts'
import { templateMatches } from './registry.ts'
import { ToolRefusal } from './errors.ts'
import { policyState } from './policy-store.ts'

const resourceContext = (ctx: ToolContext): ResourceContext => ({ person: ctx.person, agent: ctx.agent, scopes: [...ctx.scopes], clientId: ctx.clientId, db: ctx.db,
  consent: ctx.consent, operationId: ctx.operationId, idempotencyKey: ctx.idempotencyKey, continuationItemId: ctx.continuationItemId })
const projection = (record: NonNullable<Awaited<ReturnType<ResourceDefinition['read']>>>) => {
  // Retain the served text before a classifier can mutate the record.
  const text = record.text ?? JSON.stringify(record.json)
  return { text, untrusted: !!record.untrusted }
}

/** A resource read uses the same admission, decision and execution as a tool. Its classification reads the record,
 * and its execution serves that same read: the record classified is the record served, and it is read once. A call
 * executed later (after an approval wait) is classified, and so read, again first. */
export function resourceTool(rt: Runtime, uri: string): ToolDefinition | undefined {
  const resource = rt.options.resources?.find(resource => templateMatches(resource.uriTemplate, uri))
  if (!resource) return undefined
  let classified: ReturnType<typeof projection> | undefined
  const consentFence = async (ctx: ToolContext) => {
    if (ctx.consent && (await policyState(rt)).revoked.consents.includes(ctx.consent)) throw new ToolRefusal('consent_revoked')
  }
  return {
    name: 'resources/read', title: resource.name, description: resource.description ?? resource.name,
    scope: resource.scope ?? '', readOnly: true, classes: resource.classes, clauses: [],
    inputSchema: { type: 'object', properties: { uri: { type: 'string' } }, required: ['uri'], additionalProperties: false },
    outputSchema: { type: 'object', properties: { contents: { type: 'array', items: { type: 'object' } } }, required: ['contents'], additionalProperties: false },
    async classify(_args, ctx) {
      classified = undefined
      let record: Awaited<ReturnType<typeof resource.read>>
      try { record = await resource.read(uri, resourceContext(ctx)) } catch { record = null }
      if (!record) throw new ToolRefusal('resource_unavailable')
      classified = projection(record)
      return resource.classify(record, resourceContext(ctx))
    },
    async run(_args, ctx) {
      const current = classified
      classified = undefined
      if (current === undefined) throw new ToolRefusal('resource_unavailable')
      await consentFence(ctx)
      return { result: { contents: [{ uri, mimeType: resource.mimeType ?? 'application/json', text: current.text,
        ...(current.untrusted ? { _meta: { 'com.runeditrun/untrusted': true } } : {}) }] } }
    },
  }
}
export const savedTool = (rt: Runtime, name: string, args: Record<string, unknown>) => name === 'resources/read' ? resourceTool(rt, String(args.uri)) : rt.tools.find(tool => tool.name === name)

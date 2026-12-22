import { offers } from './capabilities.mjs'
import type { Principal, Runtime } from './types.ts'
import { revoked } from './execution.ts'
import { authenticate, type Admission } from './credentials.ts'
import { narrowPrincipal } from './principal.ts'
import { admit } from './admission.ts'
import { policyRefusal, policyState, setupUrl } from './policy-store.ts'
import { explain, said } from './explain.ts'
import { toolList } from './tool-list.ts'
import { decide } from './policy/decide.ts'
import { callTool } from './pipeline.ts'
import { resourceTool } from './resource-tool.ts'
import { subscriptions } from './subscriptions.ts'
import { agentDecision, cache, doorCapabilities, challenge, discovery, metaOf, parseRequest, protocolVersion, rpcError, rpcResult, toolResult, type Rpc } from './wire.ts'

const methods = ['server/discover', 'initialize', 'tools/list', 'tools/call', 'resources/templates/list', 'resources/read', 'prompts/list', 'prompts/get', 'subscriptions/listen']
function readGuard(rt: Runtime, rpc: Rpc, state: Awaited<ReturnType<typeof policyState>>, principal: Principal): Response | null {
  const refusal = policyRefusal(rt, state, ['standard'])
  if (refusal) return rpcError(rpc.id, -32000, said(rt, refusal.code, refusal.fields), 200)
  const decision = decide({ document: state.document, revision: state.revision, call: { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id, classes: [{ class: 'standard', facts: { measure: 1 } }] }, usageToday: () => 0 })
  if (decision.result === 'blocked') return rpcError(rpc.id, -32000, said(rt, 'policy_blocked', { class: 'standard', rule: decision.deciding?.rule ?? null, revision: state.revision, setup_url: setupUrl(rt, state) }), 200)
  if (decision.result === 'unset') return rpcError(rpc.id, -32000, said(rt, 'policy_unset', { unanswered: ['standard'], setup_url: setupUrl(rt, state), revision: state.revision }), 200)
  if (decision.result === 'approval') return rpcError(rpc.id, -32000, said(rt, 'approval_required', { method: rpc.method, revision: state.revision }), 200)
  return null
}
export async function mcp(rt: Runtime, request: Request): Promise<Response> {
  if (request.method !== 'POST') return rpcError(null, -32600, said(rt, 'method_not_allowed'), 405)
  const state = await policyState(rt)
  // Keep the verified binding out of tool hooks, reviews, audit and client metadata.
  const admission: Admission = { ...state }
  const authenticated = await authenticate(rt.options, request, state.business, admission)
  // Challenge before reading the body or negotiating transport headers, even
  // for initialize. Keep resource metadata available at its well-known URL.
  if (!authenticated) return rpcError(null, -32001, said(rt, 'unauthenticated'), 401, challenge(rt))
  const rpc = await parseRequest(rt, request)
  if (rpc instanceof Response) return rpc
  if (admission.policyBehind) {
    // Check local retirement without registering the agent or spending capacity.
    const agent = await rt.options.db.prepare('SELECT revoked,sponsor FROM agent_door_agents WHERE id=?')
      .bind(authenticated.agent.id).first<{ revoked: number; sponsor: string }>()
    if (revoked(state, authenticated) || agent?.revoked || agent && agent.sponsor !== authenticated.person.id)
      return rpcError(rpc.id, -32001, said(rt, 'unauthenticated'), 401, challenge(rt))
    if (rpc.id === undefined) return new Response(null, { status: 202 })
    const refusal = policyRefusal(rt, state, [])
    if (refusal?.code === 'agents_paused') return rpcError(rpc.id, -32000, said(rt, refusal.code, refusal.fields), 200)
    return rpcError(rpc.id, -32000, {
      code: 'policy_behind',
      message: 'This app has not yet adopted the Business policy required by this grant.',
      next: 'Wait for signed policy delivery. Retry the same request with the same idempotency key if the grant is still valid.',
    }, 200)
  }
  const principal = await narrowPrincipal(rt, authenticated)
  const call: Runtime = { ...rt, admission: { seq: state.seq, businessAuthority: admission.businessAuthority, consent: authenticated.consent } }
  if (revoked(state, principal) && rpc.method !== 'tools/call') return rpcError(rpc.id, -32001, said(rt, 'unauthenticated'), 401, challenge(rt))
  if (!methods.includes(rpc.method) && !rpc.method.startsWith('notifications/')) return rpcError(rpc.id, -32601, said(rt, 'method_not_found', { method: rpc.method, supported: methods }), 404)
  if (rpc.method === 'server/discover') return rpcResult(rpc, discovery(rt))
  if (rpc.method === 'initialize') return rpcResult(rpc, { protocolVersion: protocolVersion(request, rpc), capabilities: doorCapabilities(rt), serverInfo: { name: rt.options.name, version: rt.options.version ?? '1' }, instructions: discovery(rt).instructions })
  const capacity = revoked(state, principal) ? 'revoked' : await admit(rt, principal)
  if (capacity === 'revoked' && rpc.method !== 'tools/call') return rpcError(rpc.id, -32001, said(rt, 'unauthenticated'), 401, challenge(rt))
  if (typeof capacity === 'number') return rpcError(rpc.id, -32000, said(rt, 'rate_limited', { retry_after: capacity, limit: rt.options.limits!.requestsPerMinute }), 429, { 'retry-after': String(capacity) })
  if (rpc.id === undefined) return new Response(null, { status: 202 })
  const params = rpc.params ?? {}, meta = metaOf(rpc)
  if (rpc.method === 'tools/call') {
    const answer = await callTool(call, String(params.name ?? ''), params.arguments, principal, 'mcp', meta.traceparent, undefined, params.requestState, meta['com.runeditrun/native-proof'])
    const words = await explain(rt, answer.result)
    if (answer.status === 401) return rpcError(rpc.id, -32001, words!, 401, challenge(rt))
    if (answer.status === 409) return rpcError(rpc.id, -32000, { ...words!, ...answer.result.fields }, 409)
    if (answer.status === 500) return rpcError(rpc.id, -32603, words!, 500)
    if (answer.result.code === 'tool_not_found') return rpcError(rpc.id, -32602, { ...words!, ...answer.result.fields }, 400)
    if (answer.status === 403) return rpcError(rpc.id, -32000, { ...words!, ...answer.result.fields }, 403, challenge(rt, answer.scope))
    return rpcResult(rpc, toolResult({ ...answer.result, ...(offers(rt.options.capabilities, 'resources') ? {} : { resources: undefined }) }, words, protocolVersion(request, rpc), meta['io.modelcontextprotocol/clientCapabilities'], rt.tools.find(tool => tool.name === params.name)))
  }
  if (rpc.method === 'tools/list') return toolList(call, state, principal, rpc)
  if (rpc.method === 'resources/templates/list') {
    const resources = offers(rt.options.capabilities, 'resources') && !policyRefusal(rt, state, ['standard'])
      ? rt.options.resources ?? [] : []
    const resourceTemplates = resources
      .filter(({ scope, localDiscoveryScope }) => (!scope || principal.scopes.includes(scope)) &&
        (principal.source !== 'local' || !localDiscoveryScope || principal.scopes.includes(localDiscoveryScope)))
      .sort((a, b) => a.uriTemplate.localeCompare(b.uriTemplate))
      .map(({ read: _read, classify: _classify, classes: _classes, scope: _scope, localDiscoveryScope: _localScope, ...resource }) => resource)
    return rpcResult(rpc, { ...cache, resourceTemplates })
  }
  if (rpc.method === 'prompts/list') return rpcResult(rpc, { ...cache, prompts: !offers(rt.options.capabilities, 'prompts') || policyRefusal(rt, state, ['standard']) ? [] : [...rt.options.prompts ?? []].sort((a, b) => a.name.localeCompare(b.name)).map(({ messages: _messages, ...prompt }) => prompt) })
  if (rpc.method === 'resources/read') {
    const uri = String(params.uri ?? ''), resource = resourceTool(rt, uri)
    const answer = await callTool(call, 'resources/read', { uri }, principal, 'mcp', meta.traceparent, resource, params.requestState)
    const words = await explain(rt, answer.result)
    if (answer.status === 403) return rpcError(rpc.id, -32000, { ...words!, ...answer.result.fields }, 403, challenge(rt, answer.scope))
    if (['resource_unavailable', 'tool_not_found'].includes(answer.result.code ?? '')) return rpcError(rpc.id, -32602, words!, 200)
    const resourceMeta = { 'com.runeditrun/decision': agentDecision(answer.result) }
    if (answer.result.outcome === 'pending') return rpcError(rpc.id, -32000, { ...words!, approval: answer.result.approval, requestState: answer.result.requestState, _meta: resourceMeta }, 200)
    if (answer.result.outcome !== 'done') return rpcError(rpc.id, -32000, { ...words!, ...answer.result.fields, _meta: resourceMeta }, answer.status ?? 200)
    return rpcResult(rpc, { ...cache, ...answer.result.result as object, _meta: { ...resourceMeta, ...(answer.result.review ? { 'com.runeditrun/review': answer.result.review } : {}) } })
  }
  const optional = rpc.method === 'prompts/get' ? 'prompts' : rpc.method === 'subscriptions/listen' ? 'subscriptions' : null
  if (optional && !offers(rt.options.capabilities, optional)) return rpcError(rpc.id, -32000, said(rt, 'capability_not_declared', { capability: optional }), 200)
  const refused = readGuard(rt, rpc, state, principal)
  if (refused) return refused
  if (rpc.method === 'prompts/get') {
    const prompt = rt.options.prompts?.find(prompt => prompt.name === params.name)
    if (!prompt) return rpcError(rpc.id, -32602, said(rt, 'prompt_unavailable', { name: params.name }), 200)
    const args = params.arguments
    if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args) || Object.values(args).some(value => typeof value !== 'string'))) return rpcError(rpc.id, -32602, said(rt, 'invalid_prompt_arguments'), 200)
    return rpcResult(rpc, { ...cache, description: prompt.description, messages: prompt.messages((args ?? {}) as Record<string, string>) })
  }
  if (rpc.method === 'subscriptions/listen') return subscriptions(call, request, rpc, principal, state.revision)
  return rpcError(rpc.id, -32601, said(rt, 'method_not_found', { method: rpc.method, supported: methods }), 404)
}

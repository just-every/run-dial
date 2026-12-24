import { capabilitySet, offers } from './capabilities.mjs'
import { json } from './errors.ts'
import { said, type Said } from './explain.ts'
import { noticedResult } from './arguments.ts'
import { isYes } from './standing.ts'
import type { CallResult, Runtime, ToolDefinition } from './types.ts'

export const versions = ['2026-07-28', '2025-11-25', '2025-06-18']
export interface Rpc { jsonrpc: string; id?: string | number | null; method: string; params?: Record<string, unknown> }
// This door is stateless: initialize carries its requested version; later
// requests without a version header use the oldest supported wire format.
export const protocolVersion = (request: Request, rpc: Rpc): string => request.headers.get('mcp-protocol-version') ??
  (rpc.method === 'initialize' && typeof rpc.params?.protocolVersion === 'string' ? rpc.params.protocolVersion : versions[versions.length - 1]!)
export const metaOf = (rpc: Rpc): Record<string, unknown> => rpc.params?._meta && typeof rpc.params._meta === 'object' ? rpc.params._meta as Record<string, unknown> : {}
/** A JSON-RPC error whose data is the door's answer, `{code, message, next, ...fields}`. Its message is the answer's sentence,
 * or the protocol's own error name where MCP defines one (`HeaderMismatch`, `UnsupportedProtocolVersion`). */
export const rpcError = (id: Rpc['id'], code: number, answer: Said & Record<string, unknown>, status = 400, headers: HeadersInit = {}, name?: string) =>
  json({ jsonrpc: '2.0', id: id ?? null, error: { code, message: name ?? answer.message ?? answer.code, data: answer } }, status, headers)
export const rpcResult = (rpc: Rpc, result: unknown) => json({ jsonrpc: '2.0', id: rpc.id ?? null, result })
export const resourceMetadata = (rt: Runtime) => `${rt.options.origin}/.well-known/oauth-protected-resource/mcp`
export const challenge = (rt: Runtime, scope?: string) => ({ 'www-authenticate': `Bearer ${scope ? `error="insufficient_scope", scope="${scope}", ` : ''}resource_metadata="${resourceMetadata(rt)}"` })
export const cache = { resultType: 'complete', ttlMs: 0, cacheScope: 'private' }
export const capabilities = { tools: { listChanged: true }, resources: { subscribe: true, listChanged: false }, prompts: { listChanged: false } }
export function doorCapabilities(rt: Runtime) {
  if (rt.options.capabilities === undefined) return capabilities
  return { tools: { listChanged: offers(rt.options.capabilities, 'subscriptions') },
    ...(offers(rt.options.capabilities, 'resources') ? { resources: { subscribe: offers(rt.options.capabilities, 'subscriptions'), listChanged: false } } : {}),
    ...(offers(rt.options.capabilities, 'prompts') ? { prompts: { listChanged: false } } : {}) }
}
export function discovery(rt: Runtime) {
  return { ...cache, supportedVersions: versions, capabilities: doorCapabilities(rt), instructions: `${rt.options.name}: ${rt.options.instructions ? `${rt.options.instructions} Its tools are for the ${rt.options.specialist} specialist.` : `tools for the ${rt.options.specialist} specialist.`} Act for the sponsoring person under their company policy; people decide approvals at the supplied URL. An approval_required answer with status "pending" is a wait for a person, not a failure, even where the result is marked isError.`,
    _meta: { 'com.runeditrun/capabilities': capabilitySet(rt.options.capabilities), 'io.modelcontextprotocol/serverInfo': { name: rt.options.name, version: rt.options.version ?? '1' }, 'com.runeditrun/limits': rt.options.limits, 'com.runeditrun/notTools': rt.options.notTools ?? [] } }
}
// Classification can read the report before admission. Only a completed call
// releases its facts. Keep the full decision for saved approvals and audit.
export function agentDecision({ outcome, decision }: CallResult) {
  if (!decision || outcome === 'done') return decision
  return { ...decision, classes: decision.classes.map(({ class: cls, rule, do: action }) => ({ class: cls, rule, do: action, facts: {} })) }
}
/** A wait for a person, on the protocol versions that have no result type for one. It stays `isError`: clients check a
 * successful result against the tool's output schema and refuse this answer for having no structured content. */
const held = (result: CallResult) => result.outcome === 'pending' ? { status: 'pending', approval: result.approval, ...(result.business_request ? { business_request: result.business_request } : {}) } : {}
/** Which yes the owner gave, for clients that do not show an agent the receipt. */
const yesText = {
  once: 'The owner said yes to this one only. The next one of this kind waits for the owner again, unless company policy or a lasting yes decides it.',
  standing: 'This ran on the owner\'s lasting yes. Later ones of this kind go out without asking until the owner takes it back.',
}
export function toolResult(result: CallResult, answer: Said | null, version: string, clientCapabilities: unknown, tool?: ToolDefinition) {
  const meta: Record<string, unknown> = { 'com.runeditrun/decision': agentDecision(result) }
  if (result.review) meta['com.runeditrun/review'] = result.review
  if (result.outcome === 'done' && result.receipt) meta['com.runeditrun/receipt'] = result.receipt
  if (result.untrusted) meta['com.runeditrun/untrusted'] = true
  if (result.notice) meta['com.runeditrun/notice'] = result.notice
  const notice = result.notice?.message
  if (result.outcome === 'pending' && version === '2026-07-28') {
    meta['com.runeditrun/approval'] = result.approval
    if (result.business_request) meta['com.runeditrun/business-request'] = result.business_request
    const elicits = (clientCapabilities as { elicitation?: { url?: unknown } } | null)?.elicitation?.url !== undefined
    return { resultType: 'input_required', requestState: result.requestState, _meta: meta,
      ...(elicits ? { inputRequests: { approval: { method: 'elicitation/create', params: { mode: 'url', url: result.approval!.url, message: notice ? `${answer!.message} ${notice}` : answer!.message } } } } : {}) }
  }
  const code = result.outcome === 'pending' ? 'approval_required' : result.code
  if (code) meta['com.runeditrun/error'] = { code, ...result.fields, ...(result.outcome === 'pending' ? { approval: result.approval, ...(result.business_request ? { business_request: result.business_request } : {}) } : {}) }
  const { value, text } = noticedResult(result, tool)
  return { resultType: 'complete', ...(result.outcome === 'pending' ? { requestState: result.requestState } : {}), content: [{ type: 'text', text: JSON.stringify(code ? { ...answer, ...result.fields, ...held(result), ...(notice ? { notice } : {}) } : value ?? null) },
    ...(!code && text ? [{ type: 'text', text }] : []),
    ...(!code && isYes(result.receipt?.yes) ? [{ type: 'text', text: yesText[result.receipt.yes] }] : []),
    ...(!code ? (result.resources ?? []).map(resource => ({ type: 'resource_link', ...resource })) : [])],
    ...(!code ? { structuredContent: value } : {}), isError: !!code, _meta: meta }
}
export function headerName(value: string | null): string | null {
  if (!value?.startsWith('=?base64?')) return value
  if (!value.endsWith('?=')) return null
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(value.slice(9, -2)), c => c.charCodeAt(0))) } catch { return null }
}
export async function parseRequest(rt: Runtime, request: Request): Promise<Rpc | Response> {
  if (request.headers.has('origin') && request.headers.get('origin') !== rt.options.origin) return rpcError(null, -32600, said(rt, 'origin_refused', { from: request.headers.get('origin') }), 403)
  if (new URL(request.url).searchParams.has('access_token')) return rpcError(null, -32001, said(rt, 'token_in_query'), 401, challenge(rt))
  const max = rt.options.limits!.maxBodyBytes!, sent = Number(request.headers.get('content-length'))
  const tooLarge = (fields: { sent_bytes?: number } = {}) => rpcError(null, -32600, said(rt, 'body_too_large', { max_bytes: max, ...fields }), 413)
  if (sent > max) return tooLarge({ sent_bytes: sent })
  // Decode as it arrives: a large file is then held once, as text, and not also as bytes.
  const reader = request.body?.getReader(), decoder = new TextDecoder('utf-8', { fatal: true }); let length = 0, text = '', readable = true
  const decode = (bytes?: Uint8Array) => { try { text += bytes ? decoder.decode(bytes, { stream: true }) : decoder.decode() } catch { readable = false } }
  if (reader) while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    length += chunk.value.byteLength
    if (length > max) { await reader.cancel(); return tooLarge() }
    if (readable) decode(chunk.value)
  }
  if (readable) decode()
  let rpc: Rpc
  try {
    if (!readable) throw new Error()
    rpc = JSON.parse(text) as Rpc
    text = ''
    if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string' ||
      (rpc.params !== undefined && (!rpc.params || typeof rpc.params !== 'object' || Array.isArray(rpc.params))) ||
      (rpc.id !== undefined && rpc.id !== null && typeof rpc.id !== 'string' && typeof rpc.id !== 'number')) throw new Error()
  } catch { return rpcError(null, -32700, said(rt, 'invalid_request')) }
  const version = protocolVersion(request, rpc), meta = metaOf(rpc)
  if (!versions.includes(version)) return rpcError(rpc.id, -32022, said(rt, 'unsupported_protocol_version', { supported: versions, requested: version }), 400, {}, 'UnsupportedProtocolVersion')
  const modern = version === '2026-07-28', handshake = rpc.method === 'initialize', named = ['tools/call', 'resources/read', 'prompts/get'].includes(rpc.method)
  if ((modern && !handshake && meta['io.modelcontextprotocol/protocolVersion'] !== version) ||
    (meta['io.modelcontextprotocol/protocolVersion'] !== undefined && meta['io.modelcontextprotocol/protocolVersion'] !== version) ||
    ((modern && !handshake || request.headers.has('mcp-method')) && request.headers.get('mcp-method') !== rpc.method) ||
    (named && (modern || request.headers.has('mcp-name')) && headerName(request.headers.get('mcp-name')) !== (rpc.method === 'resources/read' ? rpc.params?.uri : rpc.params?.name))) return rpcError(rpc.id, -32020, said(rt, 'header_mismatch'), 400, {}, 'HeaderMismatch')
  return rpc
}

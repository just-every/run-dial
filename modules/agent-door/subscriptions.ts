import type { AgentEvent, Principal, Runtime } from './types.ts'
import { authenticate, type Admission } from './credentials.ts'
import { decide } from './policy/decide.ts'
import { eventVisible } from './events.ts'
import { livePrincipal } from './execution.ts'
import { checkRead } from './saved-authority.ts'
import { policyRefusal, policyState } from './policy-store.ts'
import { templateMatches } from './registry.ts'
import { listedTools, listingFailed } from './tool-list.ts'
import { challenge, rpcError, type Rpc } from './wire.ts'
import { said } from './explain.ts'
import { offers } from './capabilities.mjs'

export const subscriptionLifetimeMs = 120000
export async function subscriptions(rt: Runtime, request: Request, rpc: Rpc, principal: Principal, revision: number | null): Promise<Response> {
  const requested = rpc.params?.notifications as { toolsListChanged?: unknown; resourceSubscriptions?: unknown } | undefined
  if (Array.isArray(requested?.resourceSubscriptions) && requested.resourceSubscriptions.length && !offers(rt.options.capabilities, 'resources')) return rpcError(rpc.id, -32000, said(rt, 'capability_not_declared', { capability: 'resources' }), 200)
  const uris: string[] = []
  for (const uri of Array.isArray(requested?.resourceSubscriptions) ? requested.resourceSubscriptions : []) {
    if (typeof uri !== 'string' || uris.includes(uri)) continue
    const resource = rt.options.resources?.find(resource => templateMatches(resource.uriTemplate, uri))
    if (resource && (!resource.scope || principal.scopes.includes(resource.scope))) {
      try { if (await resource.read(uri, { ...principal, db: rt.options.db })) uris.push(uri) } catch { /* Visibility refusals do not reveal existence. */ }
    }
  }
  const filter = { ...(requested?.toolsListChanged === true ? { toolsListChanged: true } : {}), ...(uris.length ? { resourceSubscriptions: uris } : {}) }
  const meta = { 'io.modelcontextprotocol/subscriptionId': rpc.id }
  const position = (await rt.options.db.prepare('SELECT COALESCE(MAX(sequence),0) AS seq FROM agent_door_events').first<{ seq: number }>())!.seq
  const initial = filter.toolsListChanged ? await listedTools(rt, await policyState(rt), principal) : []
  if (!initial) return listingFailed(rpc)
  if (principal.source === 'business') {
    try { await checkRead(rt, principal, revision) }
    catch { return rpcError(rpc.id, -32001, said(rt, 'unauthenticated'), 401, challenge(rt)) }
  }
  let cursor = position, lastTools = initial.map(tool => tool.name).join(','), stopped = false, timer: ReturnType<typeof setTimeout> | undefined
  const started = rt.now(), encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`))
      const notify = (method: string, params: object) => send({ jsonrpc: '2.0', method, params: { ...params, _meta: meta } })
      const close = () => {
        if (stopped) return
        stopped = true
        if (timer) clearTimeout(timer)
        try { send({ jsonrpc: '2.0', id: rpc.id, result: { resultType: 'complete', _meta: meta } }); controller.close() } catch { /* Consumer closed its stream. */ }
      }
      request.signal.addEventListener('abort', close, { once: true })
      notify('notifications/subscriptions/acknowledged', { notifications: filter })
      const tick = async () => {
        if (stopped) return
        try {
          const state = await policyState(rt), admission: Admission = { ...state }
          const authenticated = await authenticate(rt.options, request, state.business, admission)
          if (admission.policyBehind) return close()
          const person = authenticated && await livePrincipal(rt, authenticated)
          if (!person || policyRefusal(rt, state, ['standard']) || rt.now() - started >= subscriptionLifetimeMs) return close()
          const decision = decide({ document: state.document, revision: state.revision, call: { seed: rt.options.seed, specialist: person.agent.specialist ?? null, agent: person.agent.id, classes: [{ class: 'standard', facts: { measure: 1 } }] }, usageToday: () => 0 })
          if (decision.result === 'blocked' || decision.result === 'approval') return close()
          const rows = (await rt.options.db.prepare('SELECT sequence,event FROM agent_door_events WHERE sequence>? ORDER BY sequence LIMIT 200').bind(cursor).all<{ sequence: number; event: string }>()).results
          const updates: string[] = []
          for (const row of rows) {
            cursor = row.sequence
            const event: AgentEvent = JSON.parse(row.event)
            if (uris.includes(event.uri) && person.scopes.includes('events:read') && await eventVisible(rt, person, event)) updates.push(event.uri)
          }
          let next = lastTools
          if (filter.toolsListChanged) {
            const tools = await listedTools(rt, state, person)
            if (!tools) return close()
            next = tools.map(tool => tool.name).join(',')
          }
          // Visibility hooks can await native reads. Check this tick's identity
          // once after all of them, before emitting any of the selected URIs.
          if (person.source === 'business' && (updates.length || next !== lastTools))
            await checkRead({ ...rt, admission }, person, state.revision)
          if (stopped) return
          for (const uri of updates) notify('notifications/resources/updated', { uri })
          if (next !== lastTools) { lastTools = next; notify('notifications/tools/list_changed', {}) }
          if (!stopped) timer = setTimeout(() => { void tick() }, 1000)
        } catch { close() }
      }
      timer = setTimeout(() => { void tick() }, 1000)
    },
    cancel() { stopped = true; if (timer) clearTimeout(timer) },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } })
}

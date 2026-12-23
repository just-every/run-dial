import { ACCESS_REVOCATION_PATH, revokeAccess } from '../agent-access-revocation/index.ts'
import type { AgentDoor, AgentDoorOptions, CallResult, Runtime } from './types.ts'
import { explain } from './explain.ts'
import { capabilitySet, offers } from './capabilities.mjs'
import { registry } from './registry.ts'
import { eventsTool, appendEvents } from './events.ts'
import { personDoor } from './person-doors.ts'
import { agentPage } from './pages.ts'
import { agentDecision } from './wire.ts'
import { mcp } from './transport.ts'
import { adoptPolicy, policyState } from './policy-store.ts'
import { admit } from './admission.ts'
import { callTool } from './pipeline.ts'
import { revoked } from './execution.ts'
import { json } from './errors.ts'
import { relayDecisions } from './relay.ts'
import { NATIVE_APPROVAL_READ_PATH, relayNativeApproval } from './native-approval-read.ts'
import { STANDING_READ_PATH, relayStanding } from './standing-wire.ts'
import { INSTALLER_GRANT_PATH, issueInstallerGrant, validateInstaller } from './installer-grants.ts'
import { expireReplayCalls as expireCalls } from './erasure.ts'
import { dropFinishedPayloads } from './held-payload.ts'
import { BEARER_MAX_LIFETIME_SECONDS } from './bearer-lifetime.ts'

export { REPLAY_WINDOW_MS, agentErasureStatements, checkAgentArtifacts, relatedDecisions } from './erasure.ts'
export { heldCallErasure } from './held-payload.ts'
export type { AgentArtifactMap, AgentArtifact, Tombstone } from './erasure.ts'
export { CORE_CAPABILITIES, OPTIONAL_CAPABILITIES } from './capabilities.mjs'
export type { Capability } from './capabilities.mjs'
export { defineTool } from './registry.ts'
export { approvalStages } from './approval-stages.ts'
export { prepareBearerWrite } from './native-write.ts'
export { preparedRead } from './prepared-read.ts'
export { reviewedSnapshot, reviewGuard, type ReviewSnapshot } from './reviews.ts'
export { INSTALLER_GRANT_PATH, INSTALLER_GRANT_TYPE } from './installer-grants.ts'
export { ToolRefusal } from './errors.ts'
export { answerFor, doorAnswers, type AnswerEntry, type DoorAnswer } from './answers.ts'
export { operatorAuthPeople, operatorPolicyRefs } from './operator-people.ts'
export type * from './types.ts'
export type { DiscoveryPrincipal } from './tool-list.ts'
export type { ClassId, ClassFacts } from './policy/catalogue.ts'

/** Whether this door answers a path. Route on it, and a later door needs no new route. An app that serves more `paths` adds its own. */
export const isAgentDoorPath = (path: string) => path === '/mcp' || path === '/agents' || path.startsWith('/agents/') || path.startsWith('/.well-known/oauth-protected-resource') ||
  ['/api/rer/agent-decisions', '/api/rer/agent-policy', ACCESS_REVOCATION_PATH, INSTALLER_GRANT_PATH, NATIVE_APPROVAL_READ_PATH, STANDING_READ_PATH].includes(path)

/** For the app's scheduled cleanup: forget answers past the replay window and the contents of held calls that can no longer run. */
export async function expireReplayCalls(rt: Parameters<typeof dropFinishedPayloads>[0]) {
  await expireCalls(rt)
  await dropFinishedPayloads(rt)
}

export function createAgentDoor(options: AgentDoorOptions): AgentDoor {
  if (options.filterTools !== undefined && typeof options.filterTools !== 'function') throw new TypeError('Invalid tool discovery filter')
  if (options.companyPolicy !== undefined && (!options.companyPolicy || typeof options.companyPolicy.decide !== 'function')) throw new TypeError('Invalid company policy hook')
  capabilitySet(options.capabilities)
  validateInstaller(options)
  options = { ...options, ...(options.capabilities === undefined ? {} : { capabilities: [...options.capabilities] }) }
  if (options.capabilities !== undefined) {
    if (!options.tools.length) throw new TypeError('Declared tools must offer at least one tool')
    if (offers(options.capabilities, 'resources') && !options.resources?.length) throw new TypeError('Declared resources must offer a resource')
    if (offers(options.capabilities, 'prompts') && !options.prompts?.length) throw new TypeError('Declared prompts must offer a prompt')
  }
  const limits = { requestsPerMinute: 600, maxBodyBytes: 8 * 1048576, ...options.limits }
  if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value < 1)) throw new TypeError('Invalid capacity limits')
  const rt: Runtime = { options: { ...options, limits }, tools: registry(options), now: options.now ?? Date.now }
  rt.tools = [...rt.tools, ...(offers(options.capabilities, 'events') ? [eventsTool(rt)] : [])].sort((a, b) => a.name.localeCompare(b.name))
  return {
    async handle(request) {
      const path = new URL(request.url).pathname
      if (['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'].includes(path)) return json({ resource: `${options.origin}/mcp`, authorization_servers: options.trust ? [options.trust.issuer] : [], scopes_supported: [...new Set([...rt.tools.filter(tool => tool.exposure !== 'invoke').map(tool => tool.scope), ...(offers(options.capabilities, 'resources') ? options.resources?.flatMap(resource => resource.scope ? [resource.scope] : []) ?? [] : [])])].sort(), bearer_methods_supported: ['header'], ...(options.trust ? { bearer_max_lifetime_seconds: BEARER_MAX_LIFETIME_SECONDS } : {}) })
      if (path === '/api/rer/agent-decisions') return relayDecisions(rt, request)
      if (path === NATIVE_APPROVAL_READ_PATH) return relayNativeApproval(rt, request)
      if (path === STANDING_READ_PATH) return relayStanding(rt, request)
      if (path === ACCESS_REVOCATION_PATH) return revokeAccess(rt, request)
      if (path === INSTALLER_GRANT_PATH) return issueInstallerGrant(rt, request)
      if (path === '/api/rer/agent-policy') return adoptPolicy(rt, request)
      if (path === '/mcp' || options.paths?.includes(path)) return mcp(rt, request)
      if (path.startsWith('/agents/api/')) return personDoor(rt, request)
      if (path === '/agents' || /^\/agents\/(?:approvals|standing)\/[^/]+$/.test(path)) {
        if (request.method !== 'GET') return new Response(null, { status: 405 })
        const person = request.headers.has('authorization') ? null : await options.people.session(request)
        return agentPage(rt, request, person?.active ? person : null)
      }
      return null
    },
    async invoke(name, args, who, proofReference) {
      const answered = async (result: CallResult): Promise<CallResult> => {
        if (result.outcome === 'done') return result
        const { receipt, ...answer } = result
        const words = await explain(rt, result)
        return { ...answer, decision: agentDecision(result),
          ...(words?.message === undefined ? {} : { message: words.message }),
          ...(words?.next === undefined ? {} : { next: words.next }) }
      }
      const person = await options.people.person(who.person.id)
      if (!person?.active || person.id !== who.person.id) return answered({ outcome: 'refused', code: 'unauthenticated', decision: null })
      const principal = { person, agent: who.agent, consent: who.consent, scopes: [...who.scopes], clientId: who.clientId }
      if (revoked(await policyState(rt), { agent: principal.agent })) return answered({ outcome: 'refused', code: 'unauthenticated', decision: null })
      const capacity = await admit(rt, principal)
      if (capacity !== null) return answered(capacity === 'revoked' ? { outcome: 'refused', code: 'unauthenticated', decision: null }
        : { outcome: 'refused', code: 'rate_limited', decision: null, fields: { retry_after: capacity, limit: rt.options.limits!.requestsPerMinute } })
      return answered((await callTool(rt, name, args, principal, 'embedded', undefined, undefined, undefined, proofReference, who.operationId)).result)
    },
    async emit(event) {
      await appendEvents(rt, [{ type: event.type, uri: event.uri, actor: { kind: 'person', person: { id: event.person.id, name: event.person.name } }, data: event.data }])
    },
  }
}

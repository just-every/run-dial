import { ToolRefusal } from './errors.ts'
import type { SchemaProblem } from './types.ts'

/** What a refused or held call tells the agent: what happened, and the call, field or time that moves it on. */
export interface DoorAnswer { message: string; next: string }
/** An answer from the refusal's own fields. `origin` is this app's origin, for links in `next`. */
export type AnswerEntry = DoorAnswer | ((fields: Record<string, unknown> & { origin?: string }) => DoorAnswer)

const list = (value: unknown) => Array.isArray(value) ? value.map(String).join(', ') : String(value ?? '')
const classes = (value: unknown) => `the ${list(value)} ${Array.isArray(value) && value.length !== 1 ? 'classes' : 'class'}`
// `problems`, `arguments` and `more` come from arguments.ts. A seed refusing with the same code may send only its own fields.
const corrections = (value: unknown, more?: unknown) => Array.isArray(value) ? [...(value as SchemaProblem[]).map(({ field, reason, expected }) =>
  `${field || 'The arguments'} ${reason === 'missing' ? 'is missing; it ' : ''}must be ${expected}.`), ...(more ? ['There are more problems after these.'] : [])].join(' ') : ''
const undeclared = (f: Record<string, unknown>) => {
  const names = Array.isArray(f.arguments) ? f.arguments : [], more = Number(f.more ?? 0)
  return { names: `${list(names)}${more ? `${names.length ? ' and ' : ''}${more} ${names.length ? 'more' : more === 1 ? 'unlisted name' : 'unlisted names'}` : ''}`,
    takes: !Array.isArray(f.accepts) ? '' : f.accepts.length ? ` It takes ${list(f.accepts)}.` : ' It takes no arguments.' }
}
const agentsPage = (origin: unknown) => `${origin ?? ''}/agents`
const repaired = (origin: unknown) => `No call here works for this agent until a person pairs it again from ${agentsPage(origin)} (or the company's Business page) under an active person. Report this to the person you work for and carry on with work in other apps.`

// Admission can fail before a saved outcome is returned. Do not infer or
// disclose whether a previous call exists from the current refusal.
const reconcile = 'For an unresolved earlier call, keep its key and arguments and check the effect with an authorized read or the operator. Do not repeat the action, switch keys or widen policy to get a result.'

const parts = 'Send a file in parts that fit, each as its own call with its own idempotency_key. Split a table by rows and repeat its heading line in every part.'

/**
 * The door's code -> {message, next} table. Seeds add their own codes through
 * `createAgentDoor({ answers })`; a seed entry with the same code replaces this one.
 * A `ToolRefusal` message replaces the table's message; `fields.next` replaces its next.
 */
export const doorAnswers = {
  // Approval and review
  approval_required: f => f.url ? {
    message: `${f.approvers} must approve ${f.action} at ${f.url} before ${f.expires_at}. This request is pending.${f.first ? ' The door asks because the owner has not given a lasting yes to this way of writing to customers. Their answer covers either this one only, or this one and later ones of its kind; the receipt says which.' : ''}`,
    next: `${f.business_tool ? `Once, so that the owner is told, put it on their Today: pass the arguments of business_request in this answer, unchanged, to ${f.business_tool} at the Business, then the need it returns to session.report. ` : ''}Wait for the decision. Approval can start the action immediately. To check this request afterward, keep the same arguments. Use the original idempotency_key for a change${f.requestState ? `, or requestState "${f.requestState}" for a read` : ''}. Current policy still applies. Do not start another action.`,
  } : f.method ? {
    message: `Company policy asks a person to approve everyday work, and ${f.method} cannot open an approval request.`,
    next: 'Use a tool call for this work instead: a tool call opens an approval request and answers with its link.',
  } : {
    message: 'Current approval rules prevent this call from returning the earlier outcome. The earlier action may have taken effect.',
    next: reconcile,
  },
  held_call_too_large: f => ({ message: `A person must approve this call, and a waiting call can carry at most ${f.max_bytes} bytes of arguments. These are ${f.sent_bytes} bytes. Nothing ran and nobody was asked.`,
    next: `${parts} Each part asks for its own approval.` }),
  approval_unbound: { message: 'This older request lacks the original Business authorization. It cannot run.',
    next: `Leave this request closed. ${reconcile}` },
  approval_authority_lost: { message: 'The original Business authorization for this approval is no longer valid.',
    next: `This approval cannot be renewed. ${reconcile}` },
  approval_executing: { message: 'The decision is in and the action is running.',
    next: 'Wait for the decision record to update. Do not start another action.' },
  approval_uncertain: { message: 'The app cannot confirm the outcome of this approved action. It may have taken effect.',
    next: 'Check the native record and audit with the owner. Do not repeat this action.' },
  approval_rejected: f => f.reason ? { message: `A person declined this approval request. Their reason: ${f.reason}`,
    next: 'Respect the decision. Leave this request closed. Let the reason guide later work, and do not ask for the same thing in other words.' }
    : { message: 'A person declined this approval request.',
      next: 'Respect the decision. Leave this request closed and carry on with other work.' },
  approval_effect_changed: { message: 'A yes to this request no longer does what its page said. Nothing ran and the request still waits.',
    next: 'Wait for the owner to read the request again. Do not start another action.' },
  standing_approval_withdrawn: { message: 'The owner took back the lasting yes this call ran on, or agents were stopped, before it was sent.',
    next: 'Check the native record. If nothing was sent and it is still wanted, make the same call again with the same key. Company policy or a newer lasting yes can decide it. Otherwise it waits for the owner.' },
  approval_expired: { message: 'This approval request is no longer available for a decision.',
    next: `Leave this request closed. ${reconcile}` },
  approval_evidence_changed: { message: 'The record, policy or approvers changed. This approval no longer applies.',
    next: `Read the current record and check the terms before proposing new work. ${reconcile}` },
  review_required: { message: 'Current review rules prevent this call from returning the earlier outcome. The earlier action may have taken effect.',
    next: reconcile },

  // Company policy
  agents_paused: f => ({
    message: f.paused_by === 'business' ? 'The Business has paused every agent at this company; no tool here runs while the pause holds.'
      : 'A person paused agents on this app\'s Agents page; no tool here runs while the pause holds.',
    next: `Lifting the pause is a person's step at ${f.resume_url}. Stop calling tools here, tell the person you work for that agents are paused here, and carry on with work in other apps.`,
  }),
  policy_unavailable: f => ({
    message: `This app's copy of the Business policy expired${f.expired_at ? ` at ${f.expired_at}` : ''}, so every call here is refused until the Business sends a fresh one.`,
    next: 'Stop calling tools here; resending does not help until a new signed policy arrives from the Business. Tell the person you work for that this app\'s policy expired, and carry on with work in other apps.',
  }),
  policy_unset: f => ({
    message: `Company policy has no answer yet for ${classes(f.unanswered)}, so calls in ${Array.isArray(f.unanswered) && f.unanswered.length === 1 ? 'it' : 'them'} are refused.`,
    next: `For new work, a person can set policy at ${f.setup_url}. ${reconcile}`,
  }),
  policy_blocked: f => ({
    message: `Company policy${f.rule ? ` rule ${f.rule}` : ''} blocks ${classes(f.class)}${f.revision === null || f.revision === undefined ? '' : ` (policy revision ${f.revision})`}. This attempt was refused before execution. Earlier calls may have taken effect.`,
    next: `Report the block and continue with permitted work. ${reconcile}`,
  }),
  company_policy_denied: f => ({
    message: `This app's company rule ${f.rule} (revision ${f.revision}) denies this call. Earlier calls may have taken effect.`,
    next: `Report the block and continue with permitted work. ${reconcile}`,
  }),
  company_policy_unavailable: { message: 'The app could not check company policy for this call.',
    next: `Report company_policy_unavailable with the tool name. ${reconcile}` },
  company_policy_invalid: { message: 'The app returned an invalid company policy decision for this call.',
    next: `Report company_policy_invalid with the tool name. ${reconcile}` },

  // Who the agent acts for
  unauthenticated: f => ({ message: 'This agent\'s credential is missing, expired or revoked.',
    next: `Get a fresh access token from the authorization server named at ${f.origin ?? ''}/.well-known/oauth-protected-resource/mcp for authorized work. If a fresh token is refused too, the agent was revoked: ${repaired(f.origin)}` }),
  token_in_query: { message: 'Access tokens in the URL are refused.',
    next: 'Send the token in the Authorization header as "Bearer <token>" and remove access_token from the URL.' },
  consent_revoked: f => ({ message: 'The consent that let this agent act here was withdrawn.', next: repaired(f.origin) }),
  sponsor_unavailable: f => ({ message: 'The person this agent acts for is no longer active in this app, so the agent cannot act for them.', next: repaired(f.origin) }),
  insufficient_scope: f => ({ message: `This call needs the ${f.scope ?? 'tool\'s'} scope, which this agent's grant does not include.`,
    next: `For new work, request a token that includes scope ${f.scope ?? 'named in the WWW-Authenticate header'}; a person grants it when they approve that request. Tools within your current scopes keep working.` }),
  self_escalation: { message: 'This call would widen the access of the person this agent acts for (or the agent itself), which an agent cannot do for its own sponsor.',
    next: 'Leave your own sponsor out of the access change; the same call for another person is allowed. A person makes their own access change in the app.' },
  narrowing_contract_violation: { message: 'This tool refused these arguments because they would widen access.',
    next: 'Pass arguments that remove or keep access.' },
  native_proof_required: f => ({ message: `This call requires confirmation by a person with a recent sign-in (${f.kind}).`,
    next: `For new work, send the person to ${f.handoff} to confirm. Include their proof reference in params._meta["com.runeditrun/native-proof"] with the same arguments and idempotency_key. ${reconcile}` }),
  operation_mismatch: { message: 'This call names an operation the door did not admit, has not finished, or that belongs to another agent, tool or person.',
    next: 'Run each item inside the operation the door returned for your own finished call, with that operation\'s id.' },

  // The call itself
  tool_not_found: f => ({ message: `No tool${f.name ? ` named ${f.name}` : ''} is offered to this agent here.`, next: 'Call tools/list for the tools this door offers now, then call one of those.' }),
  capability_not_declared: f => ({ message: `This app does not offer ${f.capability} through its agent door.`, next: `Work through tools/list and the tools it returns; ${f.capability} is not available here.` }),
  resource_unavailable: { message: 'That resource does not exist here or this agent cannot see it.', next: 'Call resources/templates/list for readable resources, or a list tool for a current URI, then read that.' },
  invalid_arguments: f => ({
    message: corrections(f.problems, f.more_problems) || (f.field ? `Argument ${f.field} is ${f.reason ?? 'invalid'}.`
      : f.arguments ? `This tool takes only its declared arguments, not ${undeclared(f).names}.${undeclared(f).takes}` : 'The arguments do not match this tool\'s input schema.'),
    next: f.field === 'requestState' ? 'Pass the requestState from this same call\'s own approval_required answer, with the same arguments, or omit it for a new read.'
      : f.arguments ? `Remove ${undeclared(f).names} for a new call.` : f.problems ? 'Correct this and call again. This attempt changed nothing. Keep the original arguments when checking an earlier request.'
      : `Check ${f.field ?? 'the arguments'} against the inputSchema in tools/list. Keep the original arguments when checking an earlier request.`,
  }),
  undeclared_arguments: f => ({ message: `This tool does not take ${undeclared(f).names}, so the call did not run.${undeclared(f).takes}`,
    next: `Send what you meant under a name the tool takes, or remove ${undeclared(f).names}, then call again. The same idempotency_key still works.` }),
  idempotency_key_required: f => ({ message: ['This tool changes data and needs an idempotency_key.',
    corrections(Array.isArray(f.problems) ? f.problems.filter((problem: SchemaProblem) => problem.field !== 'idempotency_key') : undefined, f.more_problems)].filter(Boolean).join(' '),
    next: `For a new action, choose a unique key of up to 200 characters. ${reconcile}` }),
  idempotency_conflict: { message: 'This idempotency_key already identifies a different request.',
    next: `Use a unique key only for a separate, authorized action. ${reconcile}` },
  call_in_progress: { message: 'The door has no final outcome yet for this idempotency_key.',
    next: reconcile },
  revision_conflict: f => ({ message: `This call failed its revision check. The current revision is ${f.current_revision}.`,
    next: `Read the record again. For a new change, set expected_revision to the revision you checked. ${reconcile}` }),
  decision_busy: { message: 'The app was busy with another policy decision and did not admit this call.',
    next: `Allow the other decision to finish. ${reconcile}` },
  target_invalid: { message: 'The app returned an invalid target for this call.',
    next: 'Report target_invalid with the tool name to the person you work for and carry on with other tools.' },
  output_invalid: f => ({ message: 'The tool ran but its result failed validation. The effect is unconfirmed.',
    next: `Report output_invalid${f.decision_id ? ` with decision ${f.decision_id}` : ''}. Check the native record with an authorized read. Do not repeat the action.` }),
  execution_failed: f => ({ message: `The tool stopped after it started. Its effect is unknown${f.decision_id ? ` (decision ${f.decision_id})` : ''}.`,
    next: 'Check the native record with an authorized read or ask the operator to verify it. Do not repeat the action.' }),
  subject_erasure_in_progress: { message: 'A person this call concerns is being erased from this app right now, so the call did not run.',
    next: 'Leave that person\'s records alone and carry on with other work.' },
  subject_erased: { message: 'The person this call concerns was erased from this app; only a tombstone of the call remains.',
    next: 'Do not resend or recreate their data. If the call was also about other people, send it without this person as new work.' },

  // Generic codes a seed can refuse with; the seed's ToolRefusal message names the record.
  not_found: { message: 'No record matches what this call named.', next: 'Find the current id with this app\'s list or search tools, and verify it before any new work.' },
  forbidden: { message: 'The person this agent acts for lacks the access this needs here.', next: 'Carry on with other work; a person with that access does this step in the app.' },
  conflict: { message: 'The current record prevents this change.', next: `Read the current record. ${reconcile}` },
  'invalid_*': f => ({ message: `The ${String(f.code).slice(8).replace(/_/g, ' ')} given is invalid.`,
    next: 'Correct it to match the tool\'s inputSchema (tools/list shows it) for a new call.' }),

  // The wire
  rate_limited: f => ({ message: `This agent passed the door's limit of ${f.limit} requests per minute.`, next: `Wait ${f.retry_after} seconds (Retry-After) before further calls. ${reconcile}` }),
  origin_refused: f => ({ message: `Requests from origin ${f.from} are refused here.`, next: `Send the request without an Origin header, or from ${f.origin}.` }),
  body_too_large: f => ({ message: `This request is ${f.sent_bytes === undefined ? 'larger' : `${f.sent_bytes} bytes, more`} than the ${f.max_bytes} bytes this app takes in one request. Nothing ran.`,
    next: `${parts} A file sent as base64 grows by a third, so at most about ${Math.floor(Number(f.max_bytes) * 0.74)} bytes of file fit in one request.` }),
  invalid_request: { message: 'The body is not a JSON-RPC 2.0 request.',
    next: 'Send one JSON object with jsonrpc "2.0", a string method, optional object params and an optional string or number id.' },
  unsupported_protocol_version: f => ({ message: `MCP protocol version ${f.requested} is not supported here. Supported versions: ${list(f.supported)}.`,
    next: `Send MCP-Protocol-Version as one of ${list(f.supported)}.` }),
  header_mismatch: { message: 'A transport header disagrees with the request body.',
    next: 'Set Mcp-Method to the body\'s method, Mcp-Name to its tool name or resource URI, and the same protocol version in MCP-Protocol-Version and params._meta.' },
  method_not_found: f => ({ message: `This door has no method ${f.method}.`, next: `Use one of ${list(f.supported)}.` }),
  method_not_allowed: f => ({ message: 'This MCP door takes POST only.', next: `Send JSON-RPC as a POST to ${f.origin}/mcp.` }),
  prompt_unavailable: f => ({ message: `No prompt named ${f.name} is offered here.`, next: 'Call prompts/list for the prompts offered here.' }),
  invalid_prompt_arguments: { message: 'Prompt arguments must be an object of string values.', next: 'Resend with every argument value as a string.' },
} satisfies Record<string, AnswerEntry>

export type DoorCode = keyof typeof doorAnswers

/** The answer for a code: a seed entry first, then the door's, then the `invalid_*` family. */
export function answerFor(code: string, fields: Record<string, unknown> = {}, seed: Record<string, AnswerEntry> = {}): DoorAnswer | null {
  const entry: AnswerEntry | undefined = Object.hasOwn(seed, code) ? seed[code] : Object.hasOwn(doorAnswers, code) ? doorAnswers[code as DoorCode]
    : code.startsWith('invalid_') ? doorAnswers['invalid_*'] : undefined
  if (!entry) return null
  return typeof entry === 'function' ? entry({ ...fields, code }) : entry
}

/** A refusal Base raises from inside a tool run: the table's message, with the fields it names. */
export const refused = (code: DoorCode, details: Record<string, unknown> = {}) => new ToolRefusal(code, answerFor(code, details)!.message, details)

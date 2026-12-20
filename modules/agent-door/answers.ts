import { ToolRefusal } from './errors.ts'

/** What a refused or held call tells the agent: what happened, and the call, field or time that moves it on. */
export interface DoorAnswer { message: string; next: string }
/** An answer from the refusal's own fields. `origin` is this app's origin, for links in `next`. */
export type AnswerEntry = DoorAnswer | ((fields: Record<string, unknown> & { origin?: string }) => DoorAnswer)

const list = (value: unknown) => Array.isArray(value) ? value.map(String).join(', ') : String(value ?? '')
const classes = (value: unknown) => `the ${list(value)} ${Array.isArray(value) && value.length !== 1 ? 'classes' : 'class'}`
const agentsPage = (origin: unknown) => `${origin ?? ''}/agents`
const repaired = (origin: unknown) => `No call here works for this agent until a person pairs it again from ${agentsPage(origin)} (or the company's Business page) under an active person. Report this to the person you work for and carry on with work in other apps.`

/**
 * The door's code -> {message, next} table. Seeds add their own codes through
 * `createAgentDoor({ answers })`; a seed entry with the same code replaces this one.
 * A `ToolRefusal` message replaces the table's message; `fields.next` replaces its next.
 */
export const doorAnswers = {
  // Approval and review
  approval_required: f => f.url ? {
    message: `${f.approvers} must approve ${f.action} at ${f.url} before ${f.expires_at}. Nothing has run yet.`,
    next: `Carry on with other work. To collect the outcome, send this same call again with the same arguments and idempotency_key${f.requestState ? ` (a read also passes requestState "${f.requestState}")` : ''}: it runs once approved, and answers approval_rejected or approval_expired if it is declined or not decided by ${f.expires_at}.`,
  } : f.method ? {
    message: `Company policy asks a person to approve everyday work, and ${f.method} cannot open an approval request.`,
    next: 'Use a tool call for this work instead: a tool call opens an approval request and answers with its link.',
  } : {
    message: 'This call needs a fresh approval: the policy changed after the earlier approval for this idempotency_key.',
    next: 'Send the call again with a new idempotency_key to open a new approval request.',
  },
  approval_rejected: { message: 'A person declined the approval request for this call. Nothing ran.',
    next: 'Do not resend it with this idempotency_key; it answers approval_rejected again. Change what was declined and send it with a new idempotency_key, or move on to other work.' },
  approval_expired: { message: 'No one decided the approval request for this call before it expired. Nothing ran.',
    next: 'Send the call again with a new idempotency_key to open a fresh approval request.' },
  approval_evidence_changed: { message: 'The record, policy or approvers behind this approval changed before it ran, so it did not run.',
    next: 'Send the call again with a new idempotency_key; it is decided against the current record and policy.' },
  review_required: { message: 'The policy now reviews this action, and the earlier outcome for this idempotency_key predates that rule.',
    next: 'Send the call again with a new idempotency_key; it runs and opens a review.' },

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
    next: `Answering the policy is a person's step at ${f.setup_url}; send them that link. Carry on with tools whose classes are already answered.`,
  }),
  policy_blocked: f => ({
    message: `Company policy${f.rule ? ` rule ${f.rule}` : ''} blocks ${classes(f.class)}${f.revision === null || f.revision === undefined ? '' : ` (policy revision ${f.revision})`}. Nothing ran.`,
    next: `Agents cannot change policy. Do the job with an action outside ${classes(f.class)}, or report the block and carry on with other work; a person changes the rule at ${f.setup_url}.`,
  }),
  company_policy_denied: f => ({
    message: `This app's company rule ${f.rule} (revision ${f.revision}) denies this call. Nothing ran.`,
    next: 'Choose a different action, or arguments outside that rule; agents do not edit company rules.',
  }),
  company_policy_unavailable: { message: 'This app\'s company policy check failed before it answered, so the call did not run.',
    next: 'Resend the same call with the same idempotency_key; nothing ran. If it answers this again, report company_policy_unavailable with the tool name.' },
  company_policy_invalid: { message: 'This app\'s company policy check returned an answer the door cannot read, so the call did not run.',
    next: 'Report company_policy_invalid with the tool name to the person you work for; this tool stays refused until the app is fixed. Carry on with other tools.' },

  // Who the agent acts for
  unauthenticated: f => ({ message: 'This agent\'s credential is missing, expired or revoked.',
    next: `Get a fresh access token from the authorization server named at ${f.origin ?? ''}/.well-known/oauth-protected-resource/mcp and resend. If a fresh token is refused too, the agent was revoked: ${repaired(f.origin)}` }),
  token_in_query: { message: 'Access tokens in the URL are refused.',
    next: 'Send the token in the Authorization header as "Bearer <token>" and remove access_token from the URL.' },
  consent_revoked: f => ({ message: 'The consent that let this agent act here was withdrawn.', next: repaired(f.origin) }),
  sponsor_unavailable: f => ({ message: 'The person this agent acts for is no longer active in this app, so the agent cannot act for them.', next: repaired(f.origin) }),
  insufficient_scope: f => ({ message: `This call needs the ${f.scope ?? 'tool\'s'} scope, which this agent's grant does not include.`,
    next: `Request a token that includes scope ${f.scope ?? 'named in the WWW-Authenticate header'}; a person grants it when they approve that request. Tools within your current scopes keep working.` }),
  self_escalation: { message: 'This call would widen the access of the person this agent acts for (or the agent itself), which an agent cannot do for its own sponsor.',
    next: 'Leave your own sponsor out of the access change; the same call for another person is allowed. A person makes their own access change in the app.' },
  narrowing_contract_violation: { message: 'This tool only narrows access, and these arguments would widen it. Nothing ran.',
    next: 'Pass arguments that remove or keep access, or use the tool that grants access.' },
  native_proof_required: f => ({ message: `A person must confirm this step with a recent sign-in (${f.kind}) before it runs. Nothing ran.`,
    next: `Send the person to ${f.handoff} to confirm. They get a proof reference there; resend this same call with the same idempotency_key and that reference in params._meta["com.runeditrun/native-proof"]. Carry on with other work meanwhile.` }),
  operation_mismatch: { message: 'This call names an operation the door did not admit, has not finished, or that belongs to another agent, tool or person.',
    next: 'Run each item inside the operation the door returned for your own finished call, with that operation\'s id.' },

  // The call itself
  tool_not_found: f => ({ message: `No tool${f.name ? ` named ${f.name}` : ''} is offered to this agent here.`, next: 'Call tools/list for the tools this door offers now, then call one of those.' }),
  capability_not_declared: f => ({ message: `This app does not offer ${f.capability} through its agent door.`, next: `Work through tools/list and the tools it returns; ${f.capability} is not available here.` }),
  resource_unavailable: { message: 'That resource does not exist here or this agent cannot see it.', next: 'Call resources/templates/list for readable resources, or a list tool for a current URI, then read that.' },
  invalid_arguments: f => ({
    message: f.field ? `Argument ${f.field} is ${f.reason ?? 'invalid'}.` : f.arguments ? `This tool takes only its declared arguments; ${list(f.arguments)} ${Array.isArray(f.arguments) && f.arguments.length === 1 ? 'is' : 'are'} not among them.` : 'The arguments do not match this tool\'s input schema.',
    next: f.field === 'requestState' ? 'Pass the requestState from this same call\'s own approval_required answer, with the same arguments, or leave requestState out.'
      : f.arguments ? `Remove ${list(f.arguments)} and resend.` : `Correct ${f.field ?? 'the arguments'} to match the tool's inputSchema (tools/list shows it) and resend with the same idempotency_key.`,
  }),
  undeclared_arguments: f => ({ message: `This tool takes only its declared arguments; ${list(f.arguments)} ${Array.isArray(f.arguments) && f.arguments.length === 1 ? 'is' : 'are'} not among them.`, next: `Remove ${list(f.arguments)} and resend.` }),
  idempotency_key_required: { message: 'This tool changes data and needs an idempotency_key.',
    next: 'Resend with idempotency_key set to a new unique string of up to 200 characters, and reuse that key on any retry of this same call.' },
  idempotency_conflict: { message: 'This idempotency_key was already used for a call with different arguments.',
    next: 'Use a new idempotency_key for this call. To read the earlier call\'s outcome, resend it with its exact arguments.' },
  call_in_progress: { message: 'An earlier call with this idempotency_key is still running.',
    next: 'Resend the same call with the same idempotency_key after 5 seconds to read its outcome; it never runs twice.' },
  revision_conflict: f => ({ message: `The record changed before this call; it is now at revision ${f.current_revision}. Nothing ran.`,
    next: `Read the record again, then resend with expected_revision ${JSON.stringify(f.current_revision)}.` }),
  decision_busy: { message: 'Another call held this app\'s policy decision for more than 5 seconds, so this one did not run.',
    next: 'Resend the same call with the same idempotency_key; nothing ran.' },
  target_invalid: { message: 'This tool\'s target lookup returned an invalid target, a fault in the app. Nothing ran.',
    next: 'Report target_invalid with the tool name to the person you work for and carry on with other tools.' },
  output_invalid: f => ({ message: 'The action ran and its effect is recorded, but its result failed the tool\'s output schema, so the result is withheld.',
    next: `Do not resend to redo it: the same idempotency_key returns this answer again. Read the record with a read tool to see the effect, and report output_invalid${f.decision_id ? ` with decision ${f.decision_id}` : ''}.` }),
  execution_failed: f => ({ message: `The tool stopped with an unexpected error after it started; whether its effect landed is unknown${f.decision_id ? ` (decision ${f.decision_id})` : ''}.`,
    next: 'Check with a read tool whether the effect is there. Resend only if it is absent; a resend with the same idempotency_key never runs the action twice.' }),
  subject_erasure_in_progress: { message: 'A person this call concerns is being erased from this app right now, so the call did not run.',
    next: 'Leave that person\'s records alone and carry on with other work.' },
  subject_erased: { message: 'The person this call concerns was erased from this app; only a tombstone of the call remains.',
    next: 'Do not resend or recreate their data; carry on with other work.' },

  // Generic codes a seed can refuse with; the seed's ToolRefusal message names the record.
  not_found: { message: 'No record matches what this call named.', next: 'Find the current id with this app\'s list or search tools, then resend with it.' },
  forbidden: { message: 'The person this agent acts for lacks the access this needs here.', next: 'Carry on with other work; a person with that access does this step in the app.' },
  conflict: { message: 'The record is in a state that does not allow this change. Nothing ran.', next: 'Read the record\'s current state, then send a call that fits it.' },
  'invalid_*': f => ({ message: `The ${String(f.code).slice(8).replace(/_/g, ' ')} given is invalid.`,
    next: 'Correct it to match the tool\'s inputSchema (tools/list shows it) and resend with the same idempotency_key.' }),

  // The wire
  rate_limited: f => ({ message: `This agent passed the door's limit of ${f.limit} requests per minute.`, next: `Wait ${f.retry_after} seconds (Retry-After), then resend.` }),
  origin_refused: f => ({ message: `Requests from origin ${f.from} are refused here.`, next: `Send the request without an Origin header, or from ${f.origin}.` }),
  body_too_large: f => ({ message: `The request body is larger than this door's ${f.max_bytes} byte limit.`, next: 'Send less in one request: split the work across calls or shorten the arguments.' }),
  invalid_request: { message: 'The body is not a JSON-RPC 2.0 request.',
    next: 'Send one JSON object with jsonrpc "2.0", a string method, optional object params and an optional string or number id.' },
  unsupported_protocol_version: f => ({ message: `MCP protocol version ${f.requested} is not supported here. Supported versions: ${list(f.supported)}.`,
    next: `Send MCP-Protocol-Version as one of ${list(f.supported)}.` }),
  header_mismatch: { message: 'A transport header disagrees with the request body.',
    next: 'Set Mcp-Method to the body\'s method, Mcp-Name to its tool name or resource URI, and the same protocol version in MCP-Protocol-Version and params._meta, then resend.' },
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

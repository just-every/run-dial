# Agent door

Server-only source for a seed's MCP door, local company policy, signed Business
policy adoption, pending approvals, review feed, audit and retained events. The
runtime entry is `index.ts`; [ADOPTING.md](ADOPTING.md) describes edition wiring.
The module ships no company dispositions and does not issue OAuth credentials.

`createAgentDoor(options)` returns `handle(request)`, `invoke(name,args,who)` for
embedded agents, and `emit(event)` for native person actions. `handle` returns
`null` outside its routes; the edition keeps its existing router. Public exports
also include `defineTool`, `ToolRefusal`, `operatorAuthPeople` and runtime types.
Keep this code out of browser bundles. Apply `schema/agent-door.sql` through a
new numbered edition migration before using the database-backed runtime. The policy singleton
is created on demand when recording policy or pause state or acquiring a decision lease.
A fresh or reset installation has no policy row before one of these operations.

An approved local agent can use its granted tool scopes immediately. The default local policy requires owner approval for payments and personal provider steps. A company can configure approval, review or denial for its other tools through the local policy endpoint. A paired installation uses the Business’s signed policy and honors its revocation, pause and expiry.

## Routes

| Route | Purpose |
| --- | --- |
| `POST /mcp` | Discovery, tools, resources, prompts and subscription streams. `paths` can add aliases; the token audience remains the canonical `/mcp` URI. |
| `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` | Canonical MCP resource, trusted authorization server and scopes. |
| `POST /api/rer/agent-decisions` | Signed Business pull of public decision projections; see the relay wire below. |
| `POST /api/rer/native-approval-read`, `POST /api/rer/standing-approvals-read` | Signed Business pulls of one waiting request and of the owner's lasting yeses, [for their Today](ADOPTING.md#show-waiting-requests-in-the-business). |
| `POST /api/rer/agent-policy` | Signed Business policy envelope; body `{"policy":"<JWS>"}`. |
| `POST /api/rer/agent-grants` | Installer-issued agent grant; body `{"request":"<JWS>"}` signed by the deployer-set `installer` key ring. Dark without one. |
| `GET /agents` and `GET /agents/approvals/:id` | Signed-in Agents page and exact pending action. |
| `GET /agents/api/state`, `/agents/api/audit`, `/agents/api/agents` | Private person-session state, audit and agent inventory reads. |
| `POST /agents/api/agents/:id/revoke` | Owner revocation of a recorded agent. |
| `GET` / `PUT /agents/api/policy` | Standalone owner policy read and complete-document confirmation; PUT body `{"document":{...}}`. Paired policy is managed by Business. |
| `GET /agents/api/policy/head` | Paired installation owner only. Compare the committed signed policy and exclusions using [head fingerprints](ADOPTING.md#confirming-a-business-withdrawal). |
| `POST /agents/api/pause` | Owner local Pause; body `{"paused":true}` or `false`. |
| `GET /agents/api/approvals[?after=:cursor]`, `GET /agents/api/approvals/:id`, `POST /agents/api/approvals/:id/approve` or `/reject` | Approval history and named-person decisions. The POST body includes the exact saved `revision` and `summary_sha256`. `/reject` also takes an optional `reason` of up to 1,000 characters, which the agent reads with the refusal. A decided approval can carry `declined` (`name`, `at`, `reason`) and an executed one `links` to its results. |
| `GET /agents/standing/:id`, `GET /agents/api/standing[/:id]`, `POST /agents/api/standing/:id/take-back` | The signed-in owner's own [lasting yeses](ADOPTING.md#ask-before-the-first-customer-send) and how to end one. 404 when no tool declares a kind. For a waiting first send, `/approve` also takes `"yes":"once"` or `"standing"`; without it the approval covers that one request. |
| `GET /agents/api/reviews[?after=:cursor]`, `POST /agents/api/reviews/:id/reviewed`, `/flag` or `/undo` | Review list, person marks and native reversal where supported. |

### Finding older work

On `/agents`, use **Older approvals** or **Older reviews** even if the first
page is empty. Each link advances one queue and keeps the other's position
(`approvalsAfter` and `reviewsAfter`). **Newest approvals** and **Newest reviews**
return to the head of that queue. The dashboard shows pending approvals and
open or flagged reviews. The lists also include visible history.

Both list APIs keep their original response shape, `{"approvals":[...]}` or
`{"reviews":[...]}`. Follow the same-origin relative `Link` header, for example
`Link: </agents/api/approvals?after=202>; rel="next"`, with the person's session.
**Stop only when the link is absent.** Each request checks visibility for up to
200 stored rows, newest first, and reads one extra row to detect more work.
Even several consecutive windows can be empty. The cursor marks the last
position scanned, exclusive on the next read. New arrivals stay above that
position. Each request uses current permissions and state. Supply a single
positive safe decimal integer without leading zeros or omit the cursor.
Invalid cursors return 400.

Person API mutations require the application Origin and native person session;
an Authorization header cannot stand in for that session. The edition supplies
its native sign-in and specialist prompts. The module does not create a second
application sign-in system.

Live review list items and mark responses include `version`. Each successful
mark advances it once, including a repeat by the same person at the same time.
To bind a native D1 write to a review checked before an external read, use
[`reviewedSnapshot` and `reviewGuard`](ADOPTING.md#guard-a-native-write-with-a-review).
Existing stores need the review version migration before switching Workers.

## Wire and authority

The door serves MCP `2026-07-28`, `2025-11-25` and `2025-06-18`. Modern
requests carry `params._meta` protocol version and client capabilities, plus
`MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` for named calls. Encoded
names use the UTF-8 Base64 sentinel `=?base64?...?=`. Lists have deterministic
ordering, `ttlMs` and private cache scope. Roots, Sampling and Logging are not
served. [MCP transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
defines these wire fields.

Every MCP POST, including initialize and discovery, requires a valid bearer
token. Missing or invalid credentials return 401 with the resource-metadata
challenge before protocol/header validation. Initialize can carry its version
in `params.protocolVersion` without transport metadata. Later stateless calls
without `MCP-Protocol-Version` use `2025-06-18`; clients using the modern wire
format must send its version and metadata. Supplied method/name and protocol
metadata must agree with the request. Unsupported-version errors retain their
stable code and include a plain-language message listing the supported versions.

Tools declare input and output schemas, scope, possible classes, contract clauses,
server classification and their native action. Every mutating tool also declares a
server-computed `summary`; access and security tools require `authority`. Tools
with a `cost` member are rejected until provider spend is enforced. Resource
readers declare catalogue `classes` and classify the record they read; their
reads pass through policy, review, approval and audit. They enforce current
native visibility; unknown and invisible records share the unavailable result.
The reference raw people read tools conservatively carry `sensitive` because
they expose native detail fields; its workspace witness returns fingerprints.
External content can carry untrusted result metadata:

```json
{"_meta":{"com.runeditrun/untrusted":true}}
```
Embedded calls supply explicit principal scopes and use the same execution
pipeline and audit attribution. Resource authorization, events and subscriptions
retain the originating agent/client and scopes; `currentScopes` can intersect
these with current native grants, including at approval execution.

A saved Business approval lasts as long as the policy rule says, up to 30 days
(`wait: 'P30D'`, also the door's own default). It does not end with the bearer
that asked. A No, Stop, Pause and withdrawn access end it: a revoked token,
consent or agent, a sponsor who is gone, an unpaired installation. Its private
binding retains the identifiers needed to recheck the original grant without
storing the bearer. The signed retirement route accepts a token for 31 days
after its expiry, so revoking it later still closes what it asked for. Resume
and a new token cannot revive a closed request.

Renewing the policy envelope changes nothing. If the policy itself changed, the
door decides the request again at the time of the yes. What is now blocked does
not run and answers `policy_blocked`. If other people must now approve, or the
target or facts changed, it answers `approval_evidence_changed` and the agent
asks again. If the current envelope is missing or late, the yes answers 409
`policy_unavailable` and the request keeps waiting. A pending decision past its
deadline returns 409 `approval_expired`. The original expired bearer receives
401. The same call with the same key and any live bearer of that agent returns
the pending request, and later its receipt. It never runs twice. A completed
read needs live original authority to read again.
The door checks Business reads before and after native execution and again
after bookkeeping, before returning the answer. On a reread the polling
credential and the saved approval must both remain valid. Losing either
withholds the payload, resource links and receipt. A polling credential can
expire without cancelling the original approval.

Only `pending` accepts a decision. During `executing`, a retry reports
`approval_executing` without another prompt. An unconfirmed execution reports
`approval_uncertain` and needs native reconciliation. A withdrawal can close
a hold with `approval_authority_lost`. Older unbound Business holds close with
`approval_unbound`. No retry substitutes a new grant. See the
[required migration and native batch guard](ADOPTING.md#saved-business-approvals)
for transaction boundaries and the limits of missed delivery.

Use `ctx.approvalBatch` for a single guarded effect. A seed that dispatches
during the live approval can [queue, claim and settle](ADOPTING.md#queue-claim-and-settle-in-one-saved-execution)
with `approvalStages(ctx)`. The seed owns the command journal and receipt
verification. A lost reply requires reconciliation before any further action.

Access/security tools may declare a checked target-only `widens: false` contract
with a native grant-subset journey instead of sponsor escalation. Tools declaring
`proof: 'native'` require the seed's named proof verifier and human handoff, even
under autonomous policy or after approval. See [adoption](ADOPTING.md) for the
runtime hooks, wire reference and test module declarations.

Business access tokens are ES256 `at+jwt` credentials verified against existing
owner-claim trust, with the canonical MCP audience, sponsor, agent, scopes and
at most 24 hours' lifetime and a required `consent` id. The resource metadata
advertises that limit as `bearer_max_lifetime_seconds`, and a bearer longer than
15 minutes ends when a newer policy is adopted. Resolve `sub` only
through the durable Business-person mapping, never the token's email. Business
must send settings `owner_id` and team `id` values equal to token `sub` before
minting access tokens. `operatorAuthPeople` uses the module-owned settings
mapping and re-reads each native operator with the same admission predicate as
native sessions, including `AUTH_ALLOW_LIST`. Later reads use `people.person(id)`;
changes of email cannot transfer an agent or pending approval. Local credentials require an explicit edition adapter; a rejected
recognizable Business credential cannot fall through to it. Local credential
issuance remains adopter work, except the installer-issued agent grant: with an `installer` option the
door mints the installing agent its own scoped, audited, owner-revocable grant for a declared job
([ADOPTING.md](ADOPTING.md#installer-issued-agent-grants)). When Business is stopped (a signed `detached:true` document or the owner's stop)
the door ends everything it derived from Business: no Business token is admitted for any subject (every method
answers 401 with its resource-metadata challenge and open subscriptions close on their next tick), a call admitted
with a Business token (`Principal.source: 'business'`) that was held for approval or waiting for admission is refused
as `sponsor_unavailable` without a native effect, and `person:` and `role:` approver and reviewer refs match nobody.
A principal saved by rer 0.2.95 or earlier has no `source`; approval execution treats one that has a `consent` id and was not
held through the embedded door as Business-admitted (those versions admitted a Business token only with a consent id and
never gave a local credential one), so these holds also receive the safe upgrade treatment.
`sponsor` refs, seed credentials, native sessions and embedded invocations are unchanged, and the subject mapping
stays, so a validly signed envelope that names Business people is still adopted and its Pause and revoked lists apply.
`PeopleAdapter.businessStopped()` is required. The shared `operatorAuthPeople`
adapter answers `false` only when the applied settings row has `stopped=0` and
its Business, issuer, installation subject and application audience match
the adopted policy. Send signed settings before the first policy. A Business
token receives 401 until both documents bind that installation. A policy
envelope with `document: null` leaves the policy unset.
Business token admission, `person:`/`role:` reference resolution,
held Business calls and signed decision-relay pulls require this reader to positively return `false`.
A missing or non-function method, thrown or rejected read, `true`, `undefined` or any nonboolean answer
uses the same refusal as a stopped Business: token admission returns 401, references match nobody,
held calls refuse `sponsor_unavailable`, and the relay returns empty 404. Adoption conformance checks
all four paths after signed detachment with the old policy and trust retained. A signed envelope may include
`revoked: { agents: string[], consents: string[] }`; these refuse the next call
and close affected pending approvals. All subsequent signed heads must retain
every previous exclusion, even after expiry or Resume.

The policy catalogue, validator and decision function derive from platform
commit `72aa71c03d943b53ed43dc73cac17d412c00d8fb`, paths
`src/business/agent-policy/{catalogue,document,decide}.ts`; see
[policy provenance](policy/PROVENANCE.md). Named class rules beat wildcard
rules; scope-field count, stricter disposition and document order break ties.
Every carried class needs a catch-all answer. Across classes, unset refuses;
otherwise blocked, approval, review, autonomous is the order of strictness.

Signed policy adoption verifies the existing owner-claim issuer, app audience,
installation subject, ring and revision signature. With Business settings
installed, a missing or mismatched applied document returns 409 without
installing a head. Stop retains the document for matching policy deliveries.
A greater sequence may replace the head within this binding if
it preserves all exclusions and the signature of any reused current revision.
An equal sequence with later issue time may change only `iat`/`exp`,
retaining all authority and the exact revision signature. Before requests the
verifier renews an envelope with less than 60 seconds left, keeping its 300-second lifetime. The closed
answer is `{"adopted":{"seq":n,"revision":r},"door":{"classes":[{"class":"standard","tools":["seed.area.verb"]}]}}`,
where `revision` can be null. On success `Rer-Adopted-Policy-Sha256` identifies
the precise compact JWS committed by this request. An HTTP 409 requires
reconciliation. Resources also contribute declared classes. A
Business rule with `max_per_day` must name a `seed`; unscoped daily limits are
refused as `policy_document_invalid` with the rule's `.seed` path, because this
installation cannot reserve company-wide usage. A named `person:` ref must
resolve to an active mapped Business person at adoption or have a recorded retirement.
Retired references match nobody and never remove a required approval. The signed
envelope remains verbatim until Business delivers a policy without the reference;
only the value-free suppression digest/marker persists across archive restore.
Unsigned local policy and stored copies use the erasure marker, including late
writes. Operator erasure uses `retire: { refs }` and `operatorPolicyRefs` in the
native batch; see ADOPTING.md for selectors and retention reporting.
`GET /agents/api/state` reports `policy.pending_retirement`, the number of
distinct retired approver/reviewer references still in force. The Agents page
shows a replacement notice with the Business policy link or local editor. Paired approver and
reviewer refs use Business member ids and roles, independent of native roles. Invalid input leaves the last valid state intact.
Expired adopted policy refuses agent work; unpairing uses the retained local
document, or leaves policy unset. Adoption delivery and the paired computer's
self-host transport are outside this module.

## Business decision relay (W-R1–W-R5)

The Business pulls the seed's audit; the seed never calls Business, holds no
signing key and has no outbox. This route is dark until Business starts pulling.
Only MCP calls with Business consent and an adopted envelope enter the feed.
Local credentials and embedded calls stay in the seed's own audit.

- **W-R1:** `POST /api/rer/agent-decisions` takes exactly
  `{"pull":"<compact JWS>"}`, at most 8 KiB. Authorization, cookies and Origin
  are not used. Other methods return 405.
- **W-R2:** the platform ring signs the exact ES256 header
  `{alg:"ES256",typ:"rer-agent-decisions+jwt",kid}` and closed claims
  `{v:1,iss,aud,sub,business,after,limit,iat,exp,jti}`. Issuer, app origin and
  installation subject match trust. `after` is an integer ≥0, `limit` is 1–200,
  `exp-iat` is at most 60 seconds, `iat` is at most 30 seconds ahead and `exp`
  is still in the future.
- **W-R3:** check body shape (400 `relay_invalid`), trust (empty 404), signature
  and closed claims (401 `relay_unauthenticated`), Business stop (empty 404),
  then the adopted Business (empty 404 for a different Business). Other
  refusals contain only `{code}`. Pause still relays its refused decisions.
- **W-R4:** a 200 answer is exactly `{decisions,cursor,head,more}`. Decisions
  ascend by feed sequence; the cursor is the last returned sequence, or
  `after` for an empty page, and `more` is `cursor < head`. Pages hold at most
  `limit` entries and 65,536 UTF-8 bytes. One indexed D1 range query joins the
  audit and current approval/review state. Repeating a pull is byte-identical
  while that state remains unchanged.
- **W-R5:** the Business must reject unknown or missing keys at every level,
  secret-shaped data, nonascending sequences, duplicate ids and sequences at
  or before `after`. It keys projections by Business, installation and audit
  id, replacing a whole row only for a higher sequence.

Live projections have exactly `id`, `seq`, `at`, `tool`, `disposition`,
`outcome`, `code`, `revision`, `classes`, `agent`, `consent`, `execution_of`,
`replay_of`, `approval`, `review`, `resources`, `resource_count`. Classes are
ids only; approval holds only `{state,expires_at}` and review only `{state}`.
Resources are up to eight URIs of at most 512 characters; `resource_count`
keeps the full link count. Completed writes retain only their result link URIs
in the audit, never link names or record bodies. No arguments, sponsor identity,
agent names, facts, evidence, keys, digests, rules or traces are projected.
Approval executions and door replays have their own linked audit ids.

The trigger-maintained `agent_door_relay` holds one row per decision, capturing
its first Business. Audit, approval and review changes replace its sequence,
including native erasure. Erased projections contain exactly
`{id,seq,at,erased:true,tool,classes,disposition,agent}`. The feed retains no
subject payload. Re-pairing cannot expose an old Business's feed to a new one.
The Business holds only the public projection for each relayed decision: the
17 keys above, including raw resource URIs for records the decision touched.
Only the owner of the Business can read this external copy. Record erasure
purges the live projection through a tombstone pull, replacing its whole row
with the erased form. Unpairing, re-pairing or stopping the seed, authority loss,
an unsupported route, a rewind or 30 days without a successful pull purge that
installation's Business copy. The seed keeps no additional copy beyond its own
audit and the bounded relay feed (one row per decision). The feed is never
trimmed and can rebuild the Business copy from cursor zero. This is seed-side
support for BASE-AGENT-009; platform readers and seed adoption need their own
evidence.

Approval produces `resultType:"input_required"`, opaque `requestState`, and,
when the client advertises URL elicitation, an `inputRequests` map whose
`approval` entry is `{"method":"elicitation/create","params":{"mode":"url","message":"...","url":"..."}}`.
Retry the original call with a new JSON-RPC ID and unchanged state; URL or form
`accept` is not a person's approval. The legacy path returns
`approval_required` with the pending URL instead. Actual named-person approval
is checked through the person door. The saved summary and its canonical JSON
SHA-256 identify exactly what the person decides. Missing or stale hashes get
`approval_summary_mismatch`. A pending approval can expire or be rejected.
An approved call passes through `executing` to `executed`, `refused` (with its
code) or `uncertain`. Completion has its own audit row linked by `decision_id`. Approved runs expose `ctx.approvers`.

A waiting call keeps its arguments, because it runs from them. Once it has run,
been refused, been rejected or expired, the record drops them. It keeps the
tool, agent, sponsor, approvers and their marks, times, the argument digest, the
summary hash, the outcome and a summary without personal details;
`summary.withheld` names what was removed. The digest still tells a repeated
call from a changed one, and a repeat returns its saved answer. A call that
expires undecided drops its arguments when the next call is held, decided or
polled, or in the scheduled `expireReplayCalls`. `heldCallErasure` removes one
person from held calls and saved answers; see ADOPTING.md.
Undo is a reviewer act with `UndoContext.agent: null` and a person actor.

Mutating tools require `idempotency_key`; `expected_revision` is optional for
tools with native revision lookup. Same agent and key and arguments return the
recorded outcome; changed arguments conflict. `REPLAY_WINDOW_MS` in `erasure.ts`
is one fixed window of 30 days after completion, with no configuration or
seed override. The call's `expires_at` is set once at completion and is never
extended by replay or erasure. A call with a recorded horizon keeps that horizon.
Incomplete erased calls complete as tombstones at erasure time. Upgraded legacy
completed calls use their recorded start because no completion time was stored.
Expired calls are purged on the next door call (or `expireReplayCalls` from the
native scheduled cleanup); the database trigger deletes their private aliases
in the same transaction. Expiry is enforced even before physical cleanup.
After expiry an old key is a new request under current authorization, and can
never recover the erased value. Within the window it returns only the value-free
`subject_erased` tombstone, with no effect. Aliases and their secret never enter
archives, exports or restore. Completed mutation retries still run the native classifier for current
sponsor authority. Its optional third argument carries the original effect's
classes and facts, so it can classify consumed preparation state after enforcing
current access. Current policy admission uses the recorded effect, and the
approval receipt retains its original decision separately. A `running` audit row,
usage reservation and idempotency claim commit in one D1 batch before execution. The recorded outcome precedes finalising that row.
A replay completes a non-final audit from the durable outcome; without an outcome
it returns `call_in_progress` and runs nothing. Every attempt captures its key,
traceparent and ignored argument names before early policy refusals. Native
actions still own their transaction guards and recovery.
Admission reservations prevent concurrent calls from exceeding daily policy sums; an admission lease cannot execute after it loses its fence. Contending calls wait at most five seconds for policy admission, then recheck current authority and policy before reserving usage or executing. `decision_busy` refuses exhausted admission and `call_in_progress` refuses an already claimed call without an effect. Only lock acquisition is retried; native actions are never retried. An unexpected execution failure keeps the key claimed because the native action may have committed; the edition must reconcile that action before recovery. The module does not supply a generic long-job executor.

## Errors and capacity

| Response | Meaning |
| --- | --- |
| 200 JSON-RPC error `-32000`, `data.code = policy_behind` | The signed grant requires a later Business policy. [Wait for adoption](ADOPTING.md#grants-that-arrive-before-policy) before retrying the same request. Applies to discovery, calls and retries. |
| 200 JSON-RPC error `-32000` on `tools/list`, `data.code = policy_unavailable` | Expired Business policy hides otherwise visible tools. Retry after signed renewal if the grant remains valid. A filtered empty list still succeeds. |
| 400 `HeaderMismatch` (`-32020`) | Required transport header is missing or disagrees with the body. |
| 400 `UnsupportedProtocolVersion` (`-32022`) | Error data lists `supported` and `requested` versions. |
| 401 with Bearer `resource_metadata` challenge | Missing, invalid, expired or revoked agent authority. |
| 403 `insufficient_scope` | Challenge identifies the needed scope. |
| 403 for foreign Origin | Request cannot cross the application's Origin boundary. |
| 413 | MCP body exceeds the configured byte capacity. `body_too_large` carries `max_bytes` and, when the request declared its length, `sent_bytes`. The credential is checked before the body is read. |
| 429 `rate_limited`, with `Retry-After` | Per-agent request capacity exceeded. |
| Tool result `isError:true` with code `approval_required` (clients before 2026-07-28) | The call waits for a person and has not failed. The text JSON says `status:"pending"` and gives `approval.id`. Send the same call with the same key after the person has answered. `isError` stays, because these clients reject any other result without `structuredContent`. |
| Any other tool result `isError:true` | Text content `{code, message, next, ...fields}`; the stable code also sits in the result error metadata; for example `policy_unset`, `policy_unavailable`, `agents_paused`, `policy_blocked`, `self_escalation`, `approval_rejected`, `approval_expired`, `idempotency_conflict` or `revision_conflict`. |

The CLI conformance installation intercepts supported mail-provider requests only at the paid network edge; native invitation authorization and database effects still run. Other outbound effects are refused unless the adopter supplies its network adapter.

Every refused or held answer tells the agent what happened and what it can do next. A tool result's text content
and a JSON-RPC error's `data` are `{code, message, next, ...fields}`; the JSON-RPC `message` is the same sentence
(`HeaderMismatch` and `UnsupportedProtocolVersion` keep their protocol names there). `message` says what happened;
`next` names the call, field or time that moves the agent on, or the one step only a person can take, where, and that
the agent carries on with the rest. Embedded `invoke` returns the same `message` and `next` on its `CallResult`.

The words come from one table, `doorAnswers` in `answers.ts`, keyed by code. A seed adds its own codes, or replaces
the door's words for one, with `createAgentDoor({ answers: { code: { message, next } } })`; an entry can also be a
function of the refusal's fields. `new ToolRefusal(code, message, details)` requires its message, which names the
record and replaces the table's; `details.next` replaces the table's `next` for that one refusal. Generic seed codes
`not_found`, `forbidden`, `conflict` and the `invalid_*` family have door entries already.

### Arguments

`invalid_arguments` names up to six places to correct in one answer. Each entry in `problems` has the `field`, as a
path such as `copy.offer.href` or `items[2].id`, a `reason` (`missing` or `invalid`) and `expected`, which completes
"must be ...". `field` and `reason` repeat the first one, and `more_problems: true` says there are others. Values are
never repeated. For `anyOf` and `oneOf` the answer lists the forms the schema allows. It goes into one of them only
when the value's type or a fixed field such as `kind` rules out the rest.

An argument the tool does not declare never reaches the tool. The caller is told in the same answer:

- A new write is refused with `undeclared_arguments`, after policy and before any effect or approval request.
  `arguments` names what to correct and `accepts` lists what the tool takes. The same idempotency key still works.
- A read, a saved answer and an embedded call that continues an admitted operation go ahead with a notice. It is in
  `_notice` in the structured result, which some clients show their model instead of the text, and in
  `_meta["com.runeditrun/notice"]`. `tools/list` publishes `_notice` as an optional string for tools whose output
  schema is closed. When a schema has no room for it, the notice is a second text item. A held read carries it with the
  approval request, and embedded `invoke` returns it as `notice`.

The caller chose those names, so an answer repeats at most eight, and only plain identifiers of up to 64 characters. It
counts the rest. The audit row keeps every name in `ignored_arguments`. Arguments get this detail only after access,
Pause, Stop and an unavailable policy have been answered.

The tool error metadata keeps the bare code and fields:

```json
{"_meta":{"com.runeditrun/error":{"code":"policy_unset"}}}
```

Stable tool refusal codes are `policy_unset` (with `unanswered` and `setup_url`), `policy_unavailable`, `policy_blocked` (class, rule and revision), `approval_required` (legacy clients), `approval_rejected`, `approval_expired`, `approval_executing`, `approval_uncertain`, `approval_unbound`, `approval_authority_lost`, `approval_evidence_changed`, `self_escalation`, `agents_paused`, `idempotency_key_required`, `idempotency_conflict`, `revision_conflict` (with `current_revision`), `invalid_arguments`, `undeclared_arguments` and `output_invalid`. Native `ToolRefusal` codes pass through unchanged, with their message. `agents_paused` carries `paused_by` (`business` or `local`) and `resume_url`; tool refusals for `policy_unavailable` carry `expired_at`; `policy_blocked` also carries `setup_url`; `rate_limited` carries `retry_after` and `limit`. Person, local policy and adoption JSON refusals use `{ "code": "..." }`.
Local policy returns `policy_document_invalid` with `path`, `policy_incomplete` with `problems`, or `policy_managed_by_business`.

Provider spend caps are **not enforced**. Standalone saves containing
`spend.caps` return 409 `spend_caps_not_enforced`; `{ none: true }` works.
Business documents retain their contract and can carry caps, but state reports
`policy.spend_caps: "not_enforced"` and the Agents page displays that gap.
The state is `"none"` for an explicit no-cap answer and null without a spend answer.
Estimates, reservations and `budget_exhausted` remain follow-up work.

Default MCP capacity is **600 requests per minute per agent** and
**8,388,608 body bytes** (8 MiB), configurable through `limits`. These protect request
rate and size; they are not daily business-volume policy.

The body limit is set by Worker memory. One isolate has 128 MB and can serve
several calls at once; a full 8 MiB call holds about 60 MB at its peak before
the tool runs. A tool that parses its file into many objects needs its own lower
`maxLength`. A call that waits for a person is stored in one D1 row, which holds
2,000,000 bytes, so its arguments can be at most **1,800,000 bytes**. A larger one is
refused with `held_call_too_large` and nobody is asked. A file larger than either limit
goes in parts, each its own call with its own key.

Subscriptions poll
retained events every **one second** and close after at most **120 seconds**;
reopen the subscription and use the cursor-based events tool for replay. The
first SSE message acknowledges the honored notification filter; subsequent
resource and tool-list notifications carry the originating subscription ID. Access,
Pause and policy are rechecked while streaming. SSE has no transport replay.

## Verification boundary

`conformance/index.mjs` exports `runAgentDoorConformance` and
`validateAgentSurface` for real installations. It drives the HTTP door with a
test-only signer and signed-in person, declared native witnesses and an Agent
surface, under autonomous, held, blocked, unset and paused policy phases.
Stable `BASE-AGENT-xxx.n` point prefixes identify the checks it implements.
They are not evidence that every clause or every adopting edition has passed.
Module tests under `tests/`, this reusable journey and an edition's integrated
browser and native journey are separate evidence.

Remaining work includes full clause and tier and role and UI parity, Business delivery of grant narrowing,
Business revocation delivery, provider-spend caps and byte budgets, long jobs,
outside-mail attribution, standalone credential issuance beyond installer grants,
self-host delivery, stranger-specialist completion, generated agent docs, and
adoption of this shared policy source by the platform. Editions must report
these gaps rather than infer them from passing module checks.

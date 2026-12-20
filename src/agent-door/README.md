# Dial's company agent door

[Native tool and prepared resource reference](registry.md) lists every declared
verb with its scope, possible classes and contract clauses.

Dial mounts one copied `createAgentDoor` in the production Worker, inside native
archive admission and ahead of application authentication and setup redirects.
The CLI stays on `rer-v0.2.245`. The door uses Base commit
`270c0a32603162ce6a0ac1c945230a0d3fe2e419`. The copy record acknowledges
Dial's native receipt admission, event visibility and unit fixture adaptations
against this release. MCP negotiates `2026-07-28` and `2025-11-25`.
`2025-03-26` refuses with HTTP 400 and JSON-RPC -32022.

The declared capabilities are `tools`, `policy`, `pause`, `audit`, `idempotency`
and `events` in `agent-surface.json` and the options passed to `createAgentDoor`.
The `events` capability enables the built-in `dial.events.list` read tool on
versions of Base that gate optional families. Dial declares its `events:read`
scope, standard class, exact input/output schemas and native journey. It reads
Base's retained, access-filtered policy and approval facts through
`modules/agent-door/events.ts`.
Client and poll metadata also need `dial:read`, current native owner access
and autonomous sensitive permission. A poll transfer hides both tally changes
and closures from the old host. Returning it restores history only when the
current policy and grant permit it. Use `dial.polls.read` or `dial.clients.history`
for metered, reviewed or approval-required work. Booking and opportunity
changes have no retained feed here. Query current records again. Subscriptions
and webhook delivery remain unavailable.

On `/agents`, follow older approvals and reviews independently. For each of
`/agents/api/approvals` and `/agents/api/reviews`, follow its own `Link` header
with `rel="next"` even after an empty page. Stop when that link is absent.
Seeing a request grants no additional decision rights.

The scheduling coordinator reads native profiles, event configuration, hours,
calendar health, bookings, requests, delivery status, reports, clients, polls,
private link definitions, typed annotations and payment records. Its synchronous
commands edit profiles, draft and published event settings, schedules, booking
limits, correspondence configuration, payment configuration and appointment
product definitions; add client notes and fields; merge native clients; change
poll visibility; and revoke poll, booking-link and calendar grants. Website reads
and branding use the real native reader with its public-address checks. Creating
a product or changing a price never charges a person. There is no provider cost
registration; verification policy uses `spend: {none:true}`.

## Inspect the public tools before requesting access

Send `GET /docs/agents` with `Accept: application/json` to the installation.
No account, token or discovery scope is needed. HTML remains the default for
browsers, wildcards and ties between explicit HTML and JSON preferences.
`HEAD` selects the same type with an empty body. Both representations use
`Vary: Accept` and `Cache-Control: no-store`.

For `schema: "dial-agent-tools/1"`, check `seed` and the absolute `resource`
against the intended installation and its `/.well-known/oauth-protected-resource/mcp`.
Match the full `tools[].name` exactly. Each entry gives the primary `scope`,
the registered boolean `annotations.readOnlyHint`, possible policy `classes`
and `requirements`. Require literal `true` for a read. For example,
`dial.bookings.outcomes` reads with `dial:outcomes` and
`dial.bookings.attendance` writes with `dial:attendance`.
`requirements.idempotencyKey` indicates a required `idempotency_key` argument.
If present, `nativeProofKind` identifies required native human proof.

A shared scope such as `dial:read` can cover many tools, including sensitive
reads. Asking for that scope cannot restrict access to one tool. Review every
tool sharing the scope and stop if that breadth is unacceptable. A read hint
says nothing about the caller's rights. Live sponsor, policy, approval and
record checks still apply. Authenticated `tools/list` can be narrower.
For `dial.events.list`, `events:read` is the primary scope.
`requirements.eventVisibility.nativeRecordScopes` applies only to results
from native record readers. Those need `dial:read` and current visibility.
`nativeOwner` requires active native ownership. The `clients` conditions require
current host history and autonomous sensitive access without a sensitive or
wildcard daily cap. For `polls`, `currentHost` requires the poll to remain on
this host. `measure: "participantCount"` applies the sensitive rule to the
current number of participants. It must permit autonomous access and no
daily limit may apply to that read. These conditions govern individual results.
Policy and participant approval facts have separate checks. Pass `cursor` as
`after` until an empty page repeats the cursor.

### Check the declaration and serving release separately

Recompute `declarationSha256` as lowercase SHA-256 hex over UTF-8 JSON of
`{schema, seed, resource, tools}`. Sort object keys recursively, preserve array
order and serialize without whitespace as in `src/core/shared/stable-json.ts`.
This detects changes to the declaration. It excludes `release` and cannot
authenticate the responding Worker.

`release.seedVersion` is the source manifest label. When `release.status` is
`reported`, compare `deployment.sourceSha`, `fingerprint` and `versionId`
with `source.sha`, `fingerprint` and `provider.versionId` in a separately trusted
deploy receipt for this origin. The fingerprint covers deployment inputs,
including module and asset hashes. Missing or invalid bindings give
`status: "unavailable"` and `deployment: null`. The Worker supplies no independent
artifact proof (`artifactProof: "unavailable"`). If release verification is
required, stop without independent evidence binding the active Worker version
at this origin to the approved artifact digest. A matching response from
`/health` alone cannot establish that link.

## Scheduling-read access

Review every `dial:read` entry in `/docs/agents` before authorizing access.
The installer job “Read scheduling configuration” includes sensitive reads
such as `dial.bookings.list`, `dial.clients.history` and
`dial.payments.booking_money`. Writes, slot lookup (`dial:availability`),
the outcomes tool (`dial:outcomes`) and the event feed (`events:read`)
require separate scopes.

**Business access.** On a paired installation, use a short-lived signed
Business token for this origin's `/mcp` with `dial:read`, current consent,
an active native sponsor and a valid company policy. This works without an
installer binding. Business Stop blocks Business access.

**Installer access.** Check the [deployment prerequisites](../../scripts/delivery/README.md#who-can-issue-a-scheduling-read-grant).
Without an installer ring, `POST /api/rer/agent-grants` returns an empty 404.
Stop there and leave owner setup unchanged. Owner-claim keys confer no
installer authority. With an explicit installer ring, Dial accepts only
job `scheduling-read` and scope `dial:read`. A wider scope gets 403
`scope_not_declared`. The installer's `rer agent-grant issue` signs a one-use
ES256 request for the exact endpoint URL (60 seconds) and submits it without
cookies or an Authorization header. Dial selects the active native setup
owner as sponsor. Keep the returned local bearer grant for `/mcp` private.

Both paths enforce current native authority, policy, Pause and revocation at
`/mcp`. **Business Stop alone leaves local installer grants in place.**
The native owner can inspect grants on `/agents` and revoke the installer
agent to block use and reissue for that ID. Withdrawing a `kid` blocks grants
issued under it while it is absent. Restoring it can reactivate unexpired,
unrevoked grants on the same store. Preserve grant, revocation and audit
records when rolling back.

## Delegate scheduling

Use the signed Business door at `/mcp`. Verify the active native owner, agent,
consent and each scope with the issuer before the first call of its kind.
Neither `dial:read` nor `dial:write` includes the six permissions below.
Keep each new permission separately selectable.
The company must answer every applicable class. Follow its decision to proceed,
submit for later review, await a named person's approval or stop. An approval
cannot repair expired consent, a blocked rule or a transferred target.

1. Inspect `dial.availability.get_hours`. Configure the host profile, schedules,
   event hours, overrides and limits with the existing configuration permissions.
   Publish the intended event. Do not turn off host approval or reverse a mute.
2. Call `dial.availability.slots` (`dial:availability`) with `eventTypeId` and
   optional host date `week`, visitor zone and duration. Page by week. Nothing is
   held. The native service checks busy time, holds, buffers and limits again
   at booking. Keep calendar access and provider approvals with their owner.
3. With an agreed time and visitor choices, call `dial.bookings.create`
   (`dial:book`) with the event ID, `startAt`, `inviteeTimezone`, name, email,
   answers and chosen duration and location. For every change supply a fresh
   `idempotency_key`. Reuse it only to retry the identical request.
4. Use the current booking `id` and `occurrenceId` to move with
   `dial.bookings.reschedule` (`dial:reschedule`, new time and unchanged zone)
   or cancel with `dial.bookings.cancel` (`dial:cancel`). Preserve guest choices
   and existing management links. Re-read after a stale occurrence or conflict.
5. Read `dial.bookings.outcomes` (`dial:outcomes`) with `id` or an exact
   `installationId` and `opportunityId` pair. Read the current occurrence and
   mark independently of the association. The result omits contact details,
   answers and notes. A completed mutation receipt describes its original
   operation. Use a fresh read for current state, including after restart.
6. After the occurrence ends, use `dial.bookings.attendance` (`dial:attendance`)
   with both IDs, evidence for `attended` or `no_show`, an optional note and
   `previousMarkedAt` set to null for the first mark or the last mark time for a
   correction. Leave unknown attendance unmarked. No provider evidence is inferred.

These are synchronous, silent actions for the native host. Creation and moves
require a published free event with no pending host decision or calendar write.
The command refuses obligations such as enabled creation workflows, matching
webhooks or payment settlement. Use the existing visitor or authorized operator
flow when those obligations apply. No agent action here issues a management
link, notifies a recipient or charges anyone. Native booking history records
`system` with `agent:<operation ID>` for correlation with the signed decision.

The built journeys in `tests/agent-door/scheduling-policy.test.mjs` and
`tests/agent-door/booking-opportunity.test.mjs` cover this path. To roll back,
stop new agent work, settle or reject pending approvals and revoke new scopes
and machine readers. Restore the previous Worker against the retained store.
Keep affected reads paused on older code. There is no migration. Keep bookings, marks, associations, audit, consent and
retry records. Reconcile by ID without replaying work or sending notices.

### Shared limits for upstream

In `modules/agent-door/`, `credentials.ts` caps signed access at 900 seconds,
`installer-grants.ts` bounds installer grants to one hour through 90 days and
`erasure.ts` sets a 30-day replay window. These are separate from company policy
and an issuer must support the new scopes. `policy/document.ts` allows class
and principal filters but has no event, invitee or tool selector. The admission
rate guard in `admission.ts` stays active. Deferred provider work needs native
operation identity and fresh continuation authorization at dispatch through
`operation.ts`. Dial's ordinary outbox does not supply that proof.

## Read opportunity and campaign outcomes

For sales reporting, treat `attribution` (including `source` and `utm_campaign`) as
visitor input. Host notes and custom fields are manual testimony. Keep upstream
IDs, contact details and capabilities out of public links. A machine application
can [associate an exact booking](../../docs/API-CREDENTIALS.md#link-a-booking-to-a-sales-opportunity)
through the private integration flow. No agent tool writes these links.

With `dial:read` and native owner authority, find bookings for one known pair
without knowing the campaign, booking ID or dates. Supply both case-sensitive
IDs together (1–128 ASCII letters, digits, underscores or hyphens each).

```text
dial.bookings.list({"installationId":"west_01","opportunityId":"opp_42","limit":1,"offset":0})
dial.bookings.list({"installationId":"west_01","opportunityId":"opp_42","limit":1,"offset":1})
```

Only the latest machine receipt per booking on the native host qualifies.
The compact rows include `id`, `state`, `opportunityAssociation`, current
`occurrence` ID and start/end instants, and the host's current attendance
mark or null. Use `dial.bookings.read` with the returned `id` for detail.
Additional list filters narrow the matches before paging. Default order is
current start then booking ID. Advance `offset` by `limit` (default 100,
maximum 500) until reaching `totalCount`. Pages are live. Restart at zero
after moves or corrections. An empty result says nothing about other hosts.

Check the receipt's application against the expected writer for this installation.
Even an authorized writer can link the wrong booking. Recheck the pair and
booking against the upstream record under independent authority. Check attendance
separately from the link and scheduled time. A cancellation keeps the link,
a correction replaces it, and withdrawal removes it from discovery. Owner
history retains the revisions. Revoking the writer stops new writes and leaves
its receipts intact. Dial makes no upstream request.

For campaign reporting, run these calls using host dates.
The first call counts the campaign. Page the second call with `limit` and
`offset` to inspect its currently attended bookings. Use `tile: "created"`
without a bucket to include unmarked bookings created in the period.

```text
dial.reports.scheduling({"fromDate":"2026-12-18","throughDate":"2026-12-21","utm_campaign":"Launch"})
dial.reports.drill_through({"fromDate":"2026-12-18","throughDate":"2026-12-21","utm_campaign":"Launch","tile":"attendance","bucket":"attended"})
```

Match the downstream booking by exact `bookings[].id`. Read its current
`occurrence.id`, `state` and `attendance.status` (null attendance means
unmarked). A null `opportunityAssociation` means no current machine link.
Otherwise check its `bookingReference` equals that ID, verify the expected
`applicationId` and `installationId`, then use the exact case-sensitive
`opportunityId` in that installation under separate authority. Recheck
current upstream facts independently before acting. This receipt only
records who linked the records, how and when. It proves no qualification,
attendance, payment or consent. Re-read the report after a move or correction.

In `dial.delivery.list`, match the booking's current `occurrence.id` to
`occurrenceId`. Filter `recipientRole` for `guest` or `invitee` and use
`noticeKind` to separate confirmation, reschedule, cancellation and reminder.
A cancellation can share the rescheduled occurrence. Older commands without
a recorded purpose can have a null kind. Inspect state, attempts and retry
status before acting. Mail success records provider acceptance, not inbox
receipt. Booking history retains superseded reminders with their error codes.

Every call re-reads the native owner's authority. Signed Business `owner_id` maps
through `operator_setup_identity.operator_id` to `oa_operators.id`; token email
never selects an account. Unknown or inactive native subjects cannot act.
Business team rows remain conflicts because Dial's native operator lifecycle
supports equal owners, not Business admin/member provisioning. A local promotion
cannot create a Business binding. No native session, device, SDK, provider or
import credential is converted into an agent credential. No local-credential
adapter is installed, so failed recognizable Business tokens have no local path.
Consent, current policy, pause, native revisions, scopes and named approvals stay
in the copied pipeline. Mutations expose server summaries; native client notes
name the agent as preparer and retain the sponsoring operator as native author.
Client merge audit rows separately retain the agent actor, sponsoring owner and
real named approvers; an agent merge is never recorded as a human operator act.

Calendar disconnect uses the narrowing-only target schema and native connection
record. `calendar.grants` witnesses the actual retained connection authority;
missing authorizing identity on a connected record refuses. The other narrowing
witnesses read native voting and booking-link grants without returning capabilities.
There is no invented widening mode. Poll visibility cannot widen a native owner's
standing authority, so its surface states `sponsorEscalation:false` while retaining
a native target check; it does not name a person as the subject of a record visibility change.

The ten resource readers remain prepared in `resources.ts`, with owner checks,
record-derived sensitive classes, safe projections and untrusted text. They are
not mounted or declared as the `resources` capability: their complete resource
policy/approval/visibility proof is outstanding. Private records are available
through the declared native read tools. Missing and inaccessible resource targets
are not distinguished by the prepared readers.

The following families remain undeclared.

- **queuedLifecycle:** notifying or provider-backed bookings, new-time
  requests and approval decisions, calendar conflict restoration/deletion retry,
  management-link rotation, delivery retry, poll invitations, request transitions,
  refunds, no-show fees and invoice issuance. These native commands prepare
  outbox work, independently due reminders or provider settlement. The native
  locations are `bookings/write-commands.ts`, `bookings/reminder-commands.ts`,
  `bookings/service.ts`, `polls/service.ts`, `availability-requests/service.ts`,
  `delivery/recovery.ts` and `payments/`. The copied runtime carries Base's
  continuation audit. Dial's registry still declares synchronous native tools
  only. Its pipeline preserves the completed-receipt admission below.
- **Complete event feeds and subscriptions:** native change feeds covering all
  product changes, subscriptions and signed webhook delivery. The retained
  reads through `dial.events.list` are declared separately.
- **multiSponsor / ownerNativeAdministration:** Business team provisioning,
  operator invitations and roles, and decisions on visitor approval requests stay
  with native people and screen doors. A company approval does not invent the
  seed's human proof or a new native role.
- **mailEdges:** inbound scheduling threads, mailbox identity and outbound
  agent messages are not offered. Native configured business notifications are
  ordinary seed automation, not an agent continuation claim.
- **resourceRefresh, timedLifecycle, dualHost:** no resource refresh service,
  delayed agent jobs, timers, monthly tuning or second host is declared.
- **provider administration:** Stripe connection/status/ACH, money settlement,
  QuickBooks account mapping/export/disconnect, and messaging disconnect remain
  native connector/owner operations. Their complete typed per-run provider configurations and native grant witnesses
  have not been declared or proven. No fake authority or receipt is substituted.

OAuth, installation, import, avatar/file upload and other person-only operations
are explicit clause-backed `notTools`. Target-only agent solvers and follow-up
jobs from AGENT-002 onward are not claimed as existing native tools.

`tests/agent-door/native-owner.mjs` drives signed owner claim, rejects raw setup
and replay, completes native session-bound OAuth, and creates native fixture
records through person/public routes. `provider-edge.mjs` replaces only exact
network origins, validates the real request credentials/payload and returns
provider-shaped receipts. The provider module covers Google/SendGrid and Microsoft/Resend native OAuth, health and grant revocation; website and DNS reads keep their exact-origin fixtures. All opaque values are generated per run. The fixture
control is test-only, never a production route. The surface journey records real
native tool/class calls, narrowing witnesses and injection arguments. Base's
normal verification exits remain unchanged and failures must be reported.

Additive migrations 0099 and 0100 establish Business state. Migration 0101
copies the first door schema. Migration 0105 adds Base's replay custody, signed
decision relay, retirement records, installer grants, access revocations and
local mailbox proof. Migration 0106 repairs legacy erased approvals and guards
against delayed writes. Native erasure scrubs linked retained client payloads
and expires pending work. Archives keep durable audit and denial records.
Installer grants, replay authority, approvals and Business pairing stay local.

The native owner initializer rejects a raw setup token (403), accepts its signed
claim (303), and refuses replay (409). Per-phase fixtures reconnect the native
OAuth flow and create fresh native events, links, polls and distinct clients
through the existing person and public routes. Every public fixture participant
has an isolated synthetic network identity; real rate limits remain active.
The test-only fixture ages a synthetic occurrence for the end-time check. It supplies no production route.

The canonical BASE-AGENT clauses come only from `rer door clauses --write`.
Their presence and generated status rows do not claim completed acceptance.
Dial's contract validator uses the same clause parser as the contract generator
and maps the shared clauses explicitly in `seed.json`.

Completed receipt retrieval rechecks current scope, sponsor, consent, Pause,
native owner permission and policy against the recorded operation's facts.
It returns that operation's retained result without resolving a target that the
operation itself deleted or reclassifying a second hypothetical mutation. Fresh
keys still resolve and classify current native state. No native effect is replayed.
Retained record events use the native readers for delivery-time visibility even
though resource tools remain undeclared. Client event URIs use native profile IDs.

The listed-release archive is re-exported from the original 0061 installation
with the pinned writer so it carries a complete schema-object inventory. Its
archived rows, files and exact historical schema proof remain unchanged. See
`tests/fixtures/archive/README.md` for the fixture update. Restore still verifies
Dial's exact prior schema proof and row upgrades, with no unverified-schema
acknowledgment or relaxation of unrelated schema or ledger mismatches.

The following verbs remain outside the registry. Native paths are relative to
`src/core/features/`.

| Native verb | Undeclared family | Native path | Clauses | Reason |
| --- | --- | --- | --- | --- |
| `dial.accounting.accounts` | provider administration | `payments/accounting-routes.ts:13` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.disconnect` | provider administration | `payments/accounting-routes.ts:17` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.export` | provider administration | `payments/accounting-routes.ts:16` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.mapping_set` | provider administration | `payments/accounting-routes.ts:15` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.reconciliation_acknowledge` | ownerNativeAdministration | `payments/accounting-routes.ts:9` | `PAY-006` | Acknowledges a processor disagreement as a native person. |
| `dial.bookings.approval_cancel` | queuedLifecycle | `bookings/service.ts:91` | `BOOK-002`, `BOOK-010`, `PAY-007`, `NOTIFY-004`, `AGENT-001` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.approval_decision` | queuedLifecycle | `bookings/service.ts:90` | `BOOK-002`, `BOOK-010`, `PAY-007`, `NOTIFY-004`, `AGENT-001` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.calendar_conflict_restore` | queuedLifecycle | `bookings/service.ts:509` | `CAL-008`, `CAL-004`, `CAL-005`, `AGENT-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.calendar_deletion_retry` | queuedLifecycle | `bookings/service.ts:496` | `CAL-008`, `CAL-005`, `PAY-003`, `NOTIFY-004`, `AGENT-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.manage_link_rotate` | queuedLifecycle | `bookings/service.ts:503` | `BOOK-006` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.request_new_time` | queuedLifecycle | `bookings/service.ts:376` | `BOOK-014`, `BOOK-010`, `PAY-003`, `NOTIFY-009` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.calendar.check` | queuedLifecycle | `calendar-connection/service.ts:127` | `CAL-001`, `CAL-006`, `CAL-008`, `NOTIFY-007` | Native health reconciliation can initiate deferred managed-calendar work. |
| `dial.delivery.retry` | queuedLifecycle | `delivery/recovery.ts:11` | `NOTIFY-005`, `CAL-004`, `CAL-005` | Resends queued native side effects. |
| `dial.notices.disconnect` | provider administration | `workspace-notices/routes.ts:12` | `FLOW-005` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.payments.ach_set` | provider administration | `payments/routes.ts:34` | `PAY-001` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.payments.invoice_issue` | queuedLifecycle | `payments/invoices.ts:29` | `PAY-005`, `AGENT-001` | Requires provider settlement/dispatch and its retained native receipt. |
| `dial.payments.no_show_fee` | queuedLifecycle | `payments/money-service.ts:146` | `PAY-003`, `PAY-005`, `NOTIFY-008`, `AGENT-001` | Requires provider settlement/dispatch and its retained native receipt. |
| `dial.payments.refund` | queuedLifecycle | `payments/money-service.ts:130` | `PAY-003`, `AGENT-001` | Requires provider settlement/dispatch and its retained native receipt. |
| `dial.payments.stripe_disconnect` | provider administration | `payments/routes.ts:33` | `PAY-001` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.payments.stripe_status` | provider administration | `payments/routes.ts:28` | `PAY-001` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.polls.create` | queuedLifecycle | `polls/service.ts:9` | `POLL-001` | Fans out a private invitation per participant. |
| `dial.requests.transition` | queuedLifecycle | `availability-requests/service.ts:132` | `REQUEST-003`, `REQUEST-005` | Prepares the native request-transition notice. |

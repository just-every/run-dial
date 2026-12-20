# Dial's company agent door

[Native tool and prepared resource reference](registry.md) lists every declared
verb with its scope, possible classes and contract clauses.

Dial mounts one copied `createAgentDoor` in the production Worker, inside native
archive admission and ahead of application authentication and setup redirects.
The runtime and CLI pin is `rer-v0.2.245`, Base commit
`245a890c6cf6b3ea77b78566c0d9d3e53af58b6e`. The copy record acknowledges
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
Existing native client and poll changes are also delivered when their native
readers still authorize the subscriber. This bounded listing does not claim
subscriptions, signed webhook delivery or events for every native product change.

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

The following families remain undeclared (core subset, 2026-10-29):

- **queuedLifecycle:** booking creation/cancellation/rescheduling/new-time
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
  operator invitations/roles, and native human confirmation of attendance stay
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
The fixture module is test-only and supplies no production route or SQL writer.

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

The 116 prepared verbs from round 2 become 92 declared native verbs plus Base's built-in event listing: these 26 stay
outside the registry, and two native grant readers are added. The following
locations are relative to `src/core/features/`; no excluded verb is a mock tool.

| Native verb | Undeclared family | Native path | Clauses | Reason |
| --- | --- | --- | --- | --- |
| `dial.accounting.accounts` | provider administration | `payments/accounting-routes.ts:13` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.disconnect` | provider administration | `payments/accounting-routes.ts:17` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.export` | provider administration | `payments/accounting-routes.ts:16` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.mapping_set` | provider administration | `payments/accounting-routes.ts:15` | `PAY-006` | Connector operation; complete per-run provider configuration and native grant proof are not declared. |
| `dial.accounting.reconciliation_acknowledge` | ownerNativeAdministration | `payments/accounting-routes.ts:9` | `PAY-006` | Acknowledges a processor disagreement as a native person. |
| `dial.bookings.approval_cancel` | queuedLifecycle | `bookings/service.ts:91` | `BOOK-002`, `BOOK-010`, `PAY-007`, `NOTIFY-004`, `AGENT-001` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.approval_decision` | queuedLifecycle | `bookings/service.ts:90` | `BOOK-002`, `BOOK-010`, `PAY-007`, `NOTIFY-004`, `AGENT-001` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.attendance` | ownerNativeAdministration | `bookings/service.ts:461` | `BOOK-011`, `BOOK-010`, `AGENT-001` | Native human attendance judgment stays with its person door. |
| `dial.bookings.calendar_conflict_restore` | queuedLifecycle | `bookings/service.ts:509` | `CAL-008`, `CAL-004`, `CAL-005`, `AGENT-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.calendar_deletion_retry` | queuedLifecycle | `bookings/service.ts:496` | `CAL-008`, `CAL-005`, `PAY-003`, `NOTIFY-004`, `AGENT-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.cancel` | queuedLifecycle | `bookings/service.ts:402` | `BOOK-008`, `BOOK-009`, `BOOK-010`, `PAY-003`, `PAY-005`, `NOTIFY-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.create` | queuedLifecycle | `bookings/operator-creation.ts:37` | `BOOK-001`, `BOOK-002`, `BOOK-003`, `BOOK-012`, `REQUEST-003`, `NOTIFY-001` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.manage_link_rotate` | queuedLifecycle | `bookings/service.ts:503` | `BOOK-006` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.request_new_time` | queuedLifecycle | `bookings/service.ts:376` | `BOOK-014`, `BOOK-010`, `PAY-003`, `NOTIFY-009` | The native command prepares outbox/provider work beyond the synchronous admission. |
| `dial.bookings.reschedule` | queuedLifecycle | `bookings/service.ts:428` | `BOOK-001`, `BOOK-004`, `BOOK-009`, `BOOK-010`, `NOTIFY-004` | The native command prepares outbox/provider work beyond the synchronous admission. |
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

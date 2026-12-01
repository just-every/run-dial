<!-- Generated from CONTRACT.md by contract-docs. Edit CONTRACT.md, then regenerate. -->

# Implemented contract claims

The contract census is 90 done / 52 partial / 47 missing (189 clauses).

Read each claim with its full requirement and acceptance in [CONTRACT.md](../CONTRACT.md). A partial or missing claim keeps its remaining work explicit.

AUTH-001 is done: Public authority.

Evidence: `tests/operator-auth-boundary.test.mjs`, `tests/operator-management.test.mjs`, `tests/booking-http.test.mjs`, `tests/request-json-boundary.test.mjs` ("copy-report input validation rejects malformed JSON and wrong shapes without writes, then accepts the native report"), `tests/portability-status.test.mjs`, `tests/booking-wire.test.mjs` and `tests/booking-record.test.mjs` (scoped calendar invitation routes)

Gap: None.

AUTH-002 is done: Booking nonce.

Evidence: `tests/booking-http.test.mjs`

Gap: None.

AUTH-003 is done: Booking access.

Evidence: `tests/embed-document-authorization.test.mjs`

Gap: None.

AUTH-004 is done: Calendar authorization callback.

Evidence: `tests/providers-runtime.test.mjs`

Gap: None.

AUTH-005 is done: Provider callbacks.

Evidence: `tests/providers-runtime.test.mjs`, `tests/mail-connection.test.mjs`

Gap: None.

AUTH-006 is done: First-owner admission.

Evidence: `tests/owner-signin.test.mjs`, `tests/managed-admission.test.mjs`

Gap: None.

AUTH-007 is done: Capabilities for new public surfaces.

Evidence: `tests/booking-wire/booking-links-journey.mjs`, `tests/booking-wire/invitation-manage-journey.mjs`, `src/core/features/booking-links/`, `src/core/features/bookings/repository.ts`

Gap: Routing, poll, payment-return and workflow-unsubscribe capabilities are carried by `ROUTE-001`, `POLL-001`, `PAY-001` and `FLOW-001`, which each name this clause.

AUTH-008 is partial: API credentials and connected apps.

Evidence: `tests/operator-auth-boundary.test.mjs` — direct Base administrative aliases cannot mutate authority and fixture capture never returns stale or unrelated mail; `tests/public-api/journey.mjs` — machineCredentialJourney; `tests/public-api/consent.mjs` — delegatedCredentialJourney; `scripts/verify-api-credentials.mjs` — one-time secret, last use, revocation and explicit app consent in Settings; `tests/export-base-adoption.test.mjs` — the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused.

Gap: Owner-issued personal tokens and registered OAuth machine applications use hashed secrets, named scopes, expiry, last use and next-request revocation. Conservative owner-only grant under the standing scope policy; delegated OAuth consent, admin issuance and native two-host authority proof remain. Current team-scoped reads and routing refusals are qualified; the explicit workflow grant uses the same conservative owner-only policy.

OPER-001 is partial: Roles and permissions.

Evidence: `tests/operator-management.test.mjs`, `tests/local-setup-journey.test.mjs`, `src/core/features/operators/service.ts`

Gap: The cited paths cover part of the clause; the rest is still to build.

OPER-002 is done: Operator management.

Evidence: `tests/operator-management.test.mjs`, `tests/operator-removal-mail.test.mjs`, `tests/operator-access-migration.test.mjs`

Gap: Role refusals carried by `OPER-001`.

OPER-003 is partial: Booking workspace.

Evidence: `tests/bookings-filters.test.mjs`, `tests/bookings-search-upgrade.test.mjs`, `tests/booking-choice-report.test.mjs`

Gap: Single-host 100,000-booking fixture; capacity fixture missing.

OPER-004 is done: Booking record.

Evidence: `tests/booking-axe/acceptance-records.mjs`, `tests/booking-record.test.mjs`, `scripts/verify-booking-record.mjs`

Gap: Native records show answers, annotations, both zones, history, calendar/meeting states and each email's recipient, subject, queue/send/failure state and recorded reason. At 1440 and 390 the UI retries a failed email, shows its separate sent retry and retains the original failure; Sent means provider acceptance.

EDITOR-001 is done: Owner editor.

Evidence: `scripts/verify-managed-editor.mjs`

Gap: Role refusals carried by `OPER-001`.

OPER-005 is done: Durable first run.

Evidence: `tests/first-run.test.mjs`, `tests/host-setup-journey.test.mjs`

Gap: None.

OPER-006 is missing: Editing a member's availability and event types.

Evidence: None.

Gap: No implementing code yet.

OPER-007 is missing: Workspace capacity.

Evidence: None.

Gap: No implementing code yet.

TEAM-001 is partial: Hosts as independent schedulers.

Evidence: `tests/booking-wire.test.mjs`, `tests/booking-wire/calendar-free-hosts-journey.mjs`, `tests/booking-axe/calendar-free-hosts.mjs`, `tests/export-base-adoption.test.mjs`

Gap: Owner-managed calendar-free hosts have separate handles, timezones, weekly schedules, event offers and booking conflicts. Open: member invitations and access, per-host connected calendars and conferencing, host removal, team size and routing journeys, separate host-wide limit configuration, per-host holidays and time off, and report filtering.

TEAM-002 is partial: Teams and team pages.

Evidence: `tests/team-booking-pages.test.mjs` exercises owner setup, published and listed filtering, direct unlisted links, unpublishing and unknown-handle 404s in a browser. `tests/export-base-adoption.test.mjs` verifies the round trip of team handles and event assignments.

Gap: Team members and managers, member removal with booking history, and team-specific branding, routing, workflows and reporting remain open.

ADMIN-001 is missing: Single sign-on and provisioning.

Evidence: None.

Gap: No implementing code yet.

ADMIN-002 is partial: Admin audit log.

Evidence: `tests/audit-erasure.test.mjs` ("owner reads and exports native erasure actions once without personal bridges or writes"); `tests/person-erasure.test.mjs` ("native email preview is inert; one confirmation erases personal rows, private mail and capabilities while preserving a control person", "one confirmation erases operator and self-owner invitee records while retaining native identity; unknown tables fail closed"); `tests/erasure/operator-overlap.mjs`

Gap: Owner-session JSON and full CSV now expose existing booking and availability-request erasure actions with audit ID, actor or anonymized actor, original time, action and subject kind, without an erased subject reference. Remaining: workspace log UI and browser qualification; capture of sign-ins, role changes, connection grants and revocations, event-type publication, routing and workflow changes, payment-setting changes, exports, agent actions and refused actions; admin and member permission qualification under `OPER-001`. The current `DATA-002` partial owner-case judgment, `DATA-004` done classification and current-kind round-trip judgment, API grant custody and release prerequisites remain unchanged; erasure writers, authority and retention are unchanged.

PROFILE-001 is done: Host profile.

Evidence: `src/core/features/host-profile/profile-writes.ts`, `scripts/verify-profile-authoring.mjs`, `tests/runtime.test.mjs`

Gap: The two-host journey and a team event's host zone are carried by `TEAM-001`, `TEAM-003` and `TEAM-005`, which each name this clause.

PROFILE-002 is done: Public profile.

Evidence: `tests/booking-http.test.mjs`, `src/core/features/host-profile/public.ts`

Gap: None.

PROFILE-003 is done: Avatar asset.

Evidence: `tests/avatar-upload.test.mjs`, `tests/avatar.test.mjs`

Gap: None.

EVENT-001 is done: Event type lifecycle.

Evidence: `tests/runtime.test.mjs`, `tests/event-status-trigger.test.mjs`, `tests/booking-wire/duration-journey.mjs`, `tests/booking-wire/location-journey.mjs`, `src/core/features/event-types/duplicate.ts`

Gap: Workspace/host capacity, reusable team templates and workflow attachments are carried by `OPER-007`, `TEAM-006` and `FLOW-001`, which each name this clause.

EVENT-002 is done: Scheduling constraints.

Evidence: `scripts/verify-availability-diagnostics.mjs`, `tests/availability-diagnostics.test.mjs`, `migrations/core/0052_booking_horizons.sql`; browser: `evidence/contract/2026-10-17/EVENT-002/`

Gap: None.

EVENT-003 is done: Invitee questions.

Evidence: `scripts/verify-question-defaults.mjs`, `tests/availability-diagnostics.test.mjs`, `migrations/core/0051_phone_dropdown_questions.sql`; browser: `evidence/contract/2026-10-17/EVENT-003/`

Gap: None.

EVENT-004 is done: Locations.

Evidence: `tests/booking-wire/location-journey.mjs`, `src/core/features/event-types/locations.ts`, `src/core/features/public-booking/ui/booking-location.tsx`

Gap: Provider conferencing and round-robin/collective host isolation are carried by `MEET-001`, `MEET-002`, `MEET-003`, `TEAM-003`, `TEAM-005` and `NOTIFY-008`, which each name this clause.

EVENT-005 is done: Removing an event type.

Evidence: `tests/event-status-trigger.test.mjs`

Gap: None.

EVENT-006 is done: Publication readiness.

Evidence: `tests/availability-diagnostics.test.mjs`, `tests/host-setup-journey.test.mjs`, `tests/booking-axe/request-only.mjs`

Gap: None.

EVENT-007 is partial: Group events and capacity.

Evidence: `tests/group-seat-capacity.test.mjs` and `tests/booking-wire/group-seat-journey.mjs` — native group seats and waitlist offers preserve capacity, individual authority and delivery through concurrent claims, replay, cancellation, expiry and erasure; `tests/export-base-adoption.test.mjs` — the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused (group upgrade and archive journey).

Gap: Native owner-session single-host capacity from 2 to 1,000 is implemented for free, unapproved events with one fixed duration and location, without additional guests or a connected calendar; public seats, atomic concurrent admission, individual answers, manage authority, reminders and single-seat cancellation are proven. The operator can enable a waitlist for the event. The public picker exposes full sessions with a waitlist, a freed seat triggers an offer in signup order, and the next invitee receives an offer after expiry. The default claim window is 30 minutes, capped by the event’s booking cutoff. Held remainder: browser qualification, displayed remaining seats, early slot closure, whole-slot cancellation, shared destination-calendar event and attendee privacy, priced or approval group combinations, and delegated permissions under OPER-001. Calendar-connected group configuration explicitly refuses until shared-slot delivery exists. The full EVENT-007 acceptance journey remains required; EVENT-010 follows EVENT-007. DATA-002 remains NO, DATA-004 remains held, and existing API, payment, calendar custody and release prerequisites remain unchanged.

EVENT-008 is partial: Bookings that need host approval.

Evidence: `tests/booking-wire/approval-journey.mjs` (approvalJourney), `tests/export-base-adoption.test.mjs`, `scripts/verify-approval-screens.mjs`, `migrations/core/0073_booking_approval_requests.sql`, `ERASURE.md`; `tests/booking-wire/approval-meet-journey.mjs` (approvalMeetJourney; additive Google HTTP-edge timing assertions, pending clause re-judgment)

Gap: A free event without saved-card fees can hold a request for a configurable window (default 24 hours), blocking public and operator booking doors. An authenticated owner approves or declines; only approval creates the booking, calendar event and reminders, once. Decline and expiry release the slot and send one decision notice to the invitee and host recipients only. Pending request status, host decisions, archive history, populated upgrade defaults and person erasure are asserted; screens run at 1440 and 390. Priced and saved-card-fee approval belongs to `PAY-007` (ct, 22 October 2026): the adopted refusal is withdrawn for upfront and deposit prices without saved-card fees, and for free saved-card-fee types, whose authorization/capture-or-void/detach cycles are asserted. Combining a price or deposit with saved-card fees now uses the asserted manual authorization, SetupIntent consent and capture-or-void/detach cycle. Optional tentative destination-calendar display, direct decisions from mail and native mobile approval remain unbuilt and unproved; approval-specific Google Meet conference timing is not yet asserted. Mail links to authenticated Bookings for the decision. Native move-in import uses the shared live approval hold guard; import overlapping a pending approval is not specifically asserted.

EVENT-009 is done: Invitee guests.

Evidence: `tests/booking-wire/guest-journey.mjs` (guestJourney, registered in `tests/booking-wire.test.mjs`), `tests/export-base-adoption.test.mjs`, `scripts/verify-guest-screens.mjs`, `migrations/core/0072_invitee_guests.sql`, `ERASURE.md`

Gap: Guest access defaults off; the host configures a maximum. The invitee adds two guests, each gets the destination calendar invitation and one capability-free Dial confirmation, removing a guest sends one cancellation and patches attendees once on replay, and an email address grants no manage access. Guest erasure removes guest rows and notices while preserving the invitee booking and controls. Calendar descriptions stay capability-free even after the last guest is removed. Current archives and populated prior-schema upgrades include the new record kind; settings, booking and manage screens pass at 1440 and 390. Providers are synthetic at the HTTP edge.

EVENT-010 is partial: Recurring bookings.

Evidence: `tests/recurring-preview.test.mjs`, `tests/booking-axe.test.mjs` (EVENT-010 browser journey), `tests/export-base-adoption.test.mjs`, `migrations/core/0105_weekly_booking_series.sql`

Gap: Invitees on eligible public links can confirm 2 to 24 weekly occurrences for a free, unapproved single-host event with a fixed duration and location, no connected calendar and no additional guests or group capacity. Each chosen time is revalidated and the whole series commits atomically. The native six-week journey chooses an alternate for week three and proves a competing slot claim rolls back the series and its delivery jobs. The private manage page cancels a single occurrence or this-and-following under the current cancellation policy. Each occurrence has its own reminders and 90-day manage-link lifetime. Canceled occurrences release their slot and retire pending reminders. A series preserves the event’s locked timezone and booking attribution, and the initial confirmation honors the configured redirect using the first occurrence. Series membership is part of native archive and booking erasure custody. Remaining target scope includes operator recurrence settings, every-two-weeks and monthly series, booking only the available weeks, series-wide rescheduling, one recurring provider calendar event with exceptions, and combinations with payment, approval, guests, groups or multiple hosts. The full EVENT-010 acceptance journey remains required. EVENT-007 precedes the full EVENT-010 scope, followed by OPER-001 and TEAM-001. CAL-010 and CAL-011 custody, MEET-002 and CAL-012 prerequisites, existing API, payment and calendar custody, DATA-002 NO, DATA-004 hold, and the sd-dial-c-f26 gate and landing remain prerequisites for release.

EVENT-011 is done: Invitee-selectable durations.

Evidence: `tests/booking-wire/duration-journey.mjs`, `tests/booking-wire/occurrence-duration-journey.mjs`, `tests/move-in-runtime.test.mjs`; `evidence/contract/2026-10-17/EVENT-011/`

Gap: Duration-specific pricing, team assignment, webhook payloads and reports are carried by `PAY-001`, `TEAM-003`, `TEAM-005`, `API-002` and `REPORT-001`, which each name this clause.

LINK-001 is done: Single-use links and one-off meetings.

Evidence: `tests/booking-wire/booking-links-journey.mjs`, `src/core/features/booking-links/`

Gap: None.

LINK-002 is done: Host-offered specific times.

Evidence: `tests/offered-times.test.mjs`, `tests/booking-wire/offered-times-journey.mjs`, `src/core/features/booking-links/holds.ts`

Gap: Native live-time selection, copyable link/email, configurable or absent holds, exact private offers, atomic release on booking, expiry/revocation and fresh final validation.

LINK-003 is done: Prefilled and tracked links.

Evidence: `tests/booking-wire/link-context-journey.mjs`, `src/core/features/public-booking/ui/link-context.ts`; `evidence/contract/2026-10-17/LINK-003/`

Gap: Webhook payloads, CRM handoff and reports are carried by `API-002`, `INTEG-002`, `INTEG-003`, `INTEG-004`, `INTEG-008` and `REPORT-001`, which each name this clause.

POLL-001 is partial: Meeting polls.

Evidence: `tests/booking-wire.test.mjs` ([POLL-001] native booking journey), `tests/booking-record.test.mjs` ([POLL-001] browser journey), `tests/booking-wire/poll-journey.mjs`, `tests/booking-axe/polls.mjs`, `tests/polls/native.mjs`, `tests/archive/poll-upgrade.mjs`, `tests/booking-wire/poll-reminder-journey.mjs`

Gap: Owner-created polls take up to 50 participants and 2–12 live times for unpriced, unapproved published event types. Four private browser contexts prove voting, changing a vote and host-selected counts. The host can provide booking answers and choose the meeting location. Confirmation rechecks live availability, refuses a newly busy candidate and uses BOOK-012 to commit one booking, close the poll and release the other holds together. Concurrent retries return the same booking. The first participant receives one private confirmation with the manage link even when the event usually relies on calendar-only confirmation. The other participants receive EVENT-009 guest notices, and the calendar gets one event with all participants and no shared manage link. Voting expiry still allows the host to confirm a future available candidate. Tally is hidden by default. Timed reminders have a separate native journey. Replacement-link recovery, in-flight invitation fencing and PUBLIC-003 known-expiry/used-state pages remain open.

BRAND-001 is partial: Branding and custom domain.

Evidence: `src/core/features/host-profile/profile-writes.ts`, `src/core/features/event-types/details-writes.ts`, `tests/avatar-upload.test.mjs`; `tests/booking-mail-branding.test.mjs` ("workspace branding reaches built-in and edited confirmations once with frozen retries and plain look"), `tests/booking-wire/correspondence-journey.mjs` (confirmationBrandJourney) prove native invitee and host confirmation branding, escaped text, authorized local marks, contrast-safe light and dark HTML colours, plain look and frozen retries. `tests/embed-document-authorization.test.mjs` ("owner Settings saves a logo, accessible colours and booking button text for public booking and inline embeds") proves workspace brand settings, persisted public and inline rendering at desktop and mobile widths, contrast and refused writes.

Gap: The booking label is verified on free bookings without approval. Credit removal across surfaces, other mail families, team branding, additional hostname isolation and live-account proof remain open.

LOCALE-001 is partial: Languages and time formats.

Evidence: `tests/booking-axe.test.mjs` and `tests/booking-axe/booking-locales.mjs` cover the host editor, English and Spanish booking, 12-hour and 24-hour labels on the same offers, the receipt, the 24-hour confirmation with an unrelated correspondence setting, and delivery and opening of the chosen-language manage link after rotation. `tests/booking-wire/confirmation-locale-journey.mjs` covers built-in mail, locked zones, replay, frozen retries and erasure. `tests/archive/locale-upgrade.mjs` covers populated upgrades and preservation in Base export and restore.

Gap: The ordinary single-host free booking and its built-in confirmation support English and Spanish. Remaining: browser language negotiation, French, German, Brazilian Portuguese, Italian and Dutch, complete invitee string coverage, routing forms, polls, embed qualification, other mail families and SMS, and paid, approval, guest, group and multi-host qualification. Locale-specific edited templates remain with NOTIFY-009.

TEAM-003 is partial: Round-robin events.

Evidence: `tests/booking-wire.test.mjs`, `tests/booking-wire/round-robin-journey.mjs`, and `tests/export-base-adoption.test.mjs`

Gap: Owners publish calendar-free pools with host priorities and weighted distribution. Sessionless availability checks each host for the selected duration. Ten concurrent claims commit at most one overlapping booking per host. Event caps count across the pool. The receipt uses the assigned host's zone, rescheduling keeps that host, and the booking history records the mode, priority, weight and measured count used for assignment. Pool settings and assignments round-trip in the archive. Pool bookings send invitee mail and omit automatic operator copies. Remaining acceptance includes provider-backed host calendars, assigned-host mail and calendar delivery, the 300-booking share simulation, 50 simultaneous claims, and capacity-fixture timings.

TEAM-004 is missing: Fairness reporting and rebalancing.

Evidence: None.

Gap: No implementing code yet.

TEAM-005 is missing: Collective events.

Evidence: None.

Gap: No implementing code yet.

TEAM-006 is partial: Managed event templates.

Evidence: `tests/managed-event-templates.test.mjs`, `src/core/features/teams/managed-templates.ts`, `src/core/features/event-types/ui/managed-template-panel.tsx`

Gap: Owners can distribute to individually selected active owner-hosts and lock name, duration, questions, location options and email workflows. Payment locks, whole-team distribution, admin and team-manager authority, member-only access and the five-member run remain.

TEAM-007 is missing: Reassignment, absence and delegation.

Evidence: None.

Gap: No implementing code yet.

ROUTE-001 is partial: Routing forms.

Evidence: `tests/external-routing.test.mjs` ([ROUTE-001], `tests/external-routing/hosted-journey.mjs`), `tests/export-base-adoption.test.mjs`, `src/core/features/routing/` `tests/external-routing.test.mjs`, `tests/public-api/resources.mjs`, `src/core/features/routing/`

Gap: Owners publish and edit hosted intake forms with ordered text questions, required answers, exact-match event routes and a fallback message. The account-free form uses revision-bound submission capabilities, including when a legacy form is published. An exact replay returns the original result; altered answers and forged, foreign or expired capabilities create no submission. Explicit mappings prefill editable booking text answers in the invitee’s current tab. An unavailable destination or a booking field that no longer accepts the mapped text blocks the submission. Optional hidden UTM values reach the booking. The hosted page uses the booking analytics controls and privacy notice. Archive restore preserves the form configuration and submission receipts and excludes live capabilities. Other question types, intake embeds, and route and source conversion reports remain open. Hosted forms support ordered text questions, required fields, a public URL, and one recorded response on capability replay. Matching booking answers can be prefilled and edited. Other question types, hidden fields, hosted form embeds, routing attribution and conversion reporting, and routing-form analytics remain open.

ROUTE-002 is partial: Routing rules and outcomes.

Evidence: `tests/external-routing.test.mjs`, `tests/external-routing/conditional-journey.mjs`, `tests/booking-wire/payment-journey.mjs`, `tests/booking-wire/payment-entitlements-screens.mjs`, `src/core/features/routing/`, `src/core/features/bookings/link-context.ts`

Gap: Operators preview ordered AND/OR groups for published events, custom messages and HTTPS destinations, with a configurable fallback. Submissions record the first matched rule. Hosted forms prefill matching booking questions within the same tab. The selected route's HTTPS redirect and field allowlist are applied after a direct confirmation, on the approval completion page after the host confirms, or on Stripe return after signed confirmation. An allowed inline booking embed emits the booked event before navigating its parent. Round-robin host selection and embedded payment and approval completion remain open.

ROUTE-003 is missing: CRM-owner routing and lookup.

Evidence: None.

Gap: No implementing code yet.

ROUTE-004 is missing: Routing from existing website forms.

Evidence: None.

Gap: No implementing code yet.

ROUTE-005 is partial: Routing outcomes and follow-up.

Evidence: `tests/external-routing.test.mjs` ([ROUTE-005]), `migrations/core/0118_routing_conversion.sql`

Gap: Single-workspace report counts booked, disqualified and still-unbooked qualified submissions by form, matched rule and source for the selected submission dates. A confirmation replay leaves the counts unchanged. Qualified submissions without public conversion tracking, including older matches, are excluded. Follow-up timing, disclosure and opt-out remain open.

HOME-001 is done: Product landing.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `tests/booking-axe/public-site.mjs`, `tests/runtime.test.mjs`

Gap: None.

DOCS-001 is done: Public documentation.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `src/core/features/public-site/docs/build/manifest.ts`

Gap: None.

PUBLIC-001 is done: Event presentation.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `tests/booking-axe/day-picker.mjs` (including visible description and location on the direct picker)

Gap: None.

PUBLIC-002 is done: Invitee-first flow.

Evidence: `tests/embed-document-authorization.test.mjs`

Gap: None.

PUBLIC-003 is done: Progress and recovery.

Evidence: `tests/host-setup-journey.test.mjs`, `tests/ux-simplification.test.mjs`

Gap: None.

PUBLIC-004 is done: Embed.

Evidence: `tests/embed-document-authorization.test.mjs`, `src/core/features/embeds/snippet.ts`

Gap: None.

PUBLIC-005 is done: Unavailable pages.

Evidence: `tests/embed-document-authorization.test.mjs`

Gap: None.

PUBLIC-006 is done: Abuse.

Evidence: `tests/public-blocking.test.mjs`, `tests/public-admission.test.mjs`

Gap: Role refusals carried by `OPER-001`.

EMBED-001 is partial: Website embeds and builder plugins.

Evidence: `tests/embed-document-authorization.test.mjs`, `tests/embed-document-authorization/browser.mjs`, `src/core/features/embeds/snippet.ts`, `src/core/features/embeds/embed-bootstrap.ts`

Gap: Copyable floating and text-link popups ship with prefill, attribution, direct booking lifecycle events, and the configured redirect. Builder-specific installation, height, colors, host-detail controls and parent event delivery after payment or approval handoffs remain.

EMBED-002 is missing: Browser extension.

Evidence: None.

Gap: No implementing code yet.

EMBED-003 is missing: Outlook add-in.

Evidence: None.

Gap: No implementing code yet.

EMBED-004 is missing: Gmail add-on.

Evidence: None.

Gap: No implementing code yet.

MOBILE-001 is partial: Mobile web booking and operation.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `src/core/features/public-booking/ui/event-page.tsx`

Gap: Booking, request and operator interfaces ship with responsive 390-pixel journeys; routing and poll pages and their mobile paths remain absent, and the complete 320-to-430-pixel and touch-target guarantee is not established.

MOBILE-002 is missing: Native iOS and Android apps.

Evidence: None.

Gap: No implementing code yet.

AVAIL-001 is done: Schedule and overrides.

Evidence: `tests/availability-diagnostics.test.mjs`, `src/core/features/event-types/recurring-writes.ts`, `src/core/features/event-types/override-writes.ts`

Gap: None.

AVAIL-002 is done: Valid slots.

Evidence: `tests/dst-native.test.mjs`, `tests/booking-wire.test.mjs`, `tests/providers-d1.test.mjs`

Gap: None.

AVAIL-003 is done: Buffers.

Evidence: `tests/availability-diagnostics.test.mjs`, `src/core/features/availability/engine.ts`

Gap: None.

AVAIL-004 is done: Freshness and failure.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/host-setup-journey.test.mjs`

Gap: None.

AVAIL-005 is done: Timezones.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `tests/booking-axe/timezone.mjs`

Gap: None.

AVAIL-006 is done: Daylight saving time.

Evidence: `tests/dst-native.test.mjs`, `src/core/features/availability/timezone.ts`

Gap: None.

AVAIL-007 is done: Recommendations and filters.

Evidence: `tests/booking-axe/day-picker.mjs`

Gap: None.

AVAIL-008 is partial: Response time.

Evidence: `tests/booking-axe/acceptance-capacity.mjs`

Gap: Single event type; team kinds at capacity missing.

AVAIL-009 is done: Operator diagnostics.

Evidence: `tests/availability-diagnostics.test.mjs`

Gap: None.

AVAIL-010 is done: Booking frequency and meeting-time limits.

Evidence: `scripts/availability-controls-journey.mjs`, `tests/availability-diagnostics.test.mjs`, `src/core/features/availability/booking-limits.ts`; `evidence/contract/2026-10-17/AVAIL-010/`

Gap: Independent-host ownership and role scope are carried by `TEAM-001`, `OPER-001` and `OPER-006`.

AVAIL-011 is done: Named schedules and holidays.

Evidence: `scripts/availability-controls-journey.mjs`, `tests/availability-diagnostics.test.mjs`, `src/core/features/availability/named-schedules.ts`; `evidence/contract/2026-10-17/AVAIL-011/`

Gap: Cross-member editing, role checks and actor audit are carried by `OPER-006`, `OPER-001` (`role_forbidden`) and `ADMIN-002`; `TEAM-001` carries per-host separation.

AVAIL-012 is done: Locked timezone.

Evidence: `tests/booking-wire/booking-policy-journey.mjs`, `tests/export-base-adoption.test.mjs`, `tests/archive-prior-release.test.mjs`, `migrations/core/0067_request_browser_timezone.sql`; `evidence/contract/2026-10-17/AVAIL-012/`, `evidence/contract/2026-10-21/AVAIL-012/`

Gap: Native public picker/details/receipt/manage, stored lock/browser zones, booking mail/reminders and ICS carry the locked zone. Invitee actions store the browser zone separately from the locked request-window zone; a booking created from that request preserves both through export and restore. Direct operator-created bookings explicitly show “Zone not provided by invitee.” SMS and workflow variables are carried by `FLOW-002` and `FLOW-001`, which name this clause.

BOOK-001 is done: Final validation.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/availability-diagnostics.test.mjs`

Gap: None.

BOOK-002 is done: Atomic claim.

Evidence: `tests/booking-lifecycle.test.mjs`

Gap: None.

BOOK-003 is done: Idempotent confirmation.

Evidence: `tests/lifecycle-journey.test.mjs`

Gap: None.

BOOK-004 is done: States and occurrences.

Evidence: `tests/occurrence-mail-duration.test.mjs` ("occurrence-specific mail facts survive an actual 30-to-60-minute reschedule on migrated native D1"), `tests/booking-wire.test.mjs`

Gap: None.

BOOK-005 is done: Confirmation receipt.

Evidence: `tests/booking-wire.test.mjs`, `tests/booking-axe/booking.mjs`, `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile")

Gap: Receipt contents, disabled pending join control and replacement by the stored provisioned joining link are exercised at 1440 and 390.

BOOK-006 is done: Manage link.

Evidence: `tests/embed-document-authorization.test.mjs`, `src/core/features/bookings/manage-capability.ts`

Gap: None.

BOOK-007 is done: Invitee rescheduling.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile")

Gap: None.

BOOK-008 is done: Invitee cancellation.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile")

Gap: None.

BOOK-009 is done: Operator changes.

Evidence: `tests/operator-change.test.mjs`, `tests/move-in-booking-actions.test.mjs`

Gap: Role refusals carried by `OPER-001`.

BOOK-010 is done: History.

Evidence: `tests/booking-wire.test.mjs`, `src/core/features/bookings/service.ts`

Gap: None.

BOOK-011 is done: Attendance.

Evidence: `tests/booking-axe.test.mjs` ("public booking, operator and public-site accessibility sweep at desktop and mobile"), `tests/booking-axe/keyboard-bookings.mjs`, `tests/move-in-runtime.test.mjs`, `tests/person-erasure.test.mjs`, `tests/no-show-rebooking.test.mjs`

Gap: Role refusals carried by `OPER-001`.

BOOK-012 is done: Operator-created booking.

Evidence: `tests/operator-creation-recovery.test.mjs`, `tests/operator-temporal.test.mjs`

Gap: Role refusals carried by `OPER-001`.

BOOK-013 is done: Redirect after booking.

Evidence: `tests/booking-wire/link-context-journey.mjs`, `src/core/features/bookings/link-context.ts`, `src/core/features/embeds/embed-bootstrap.ts`, `tests/embed-document-authorization.test.mjs`; `evidence/contract/2026-10-17/BOOK-013/`

Gap: The popup widget is exercised under `EMBED-001`. Per-routing-route configuration remains under `ROUTE-002`.

BOOK-014 is partial: Ask the invitee to pick a new time.

Evidence: `tests/booking-wire/reschedule-request-journey.mjs`, `tests/booking-wire/reschedule-request-context-journey.mjs` ("host reschedule requests preserve stored answers and guests through released and held invitee picks"), `src/core/features/bookings/reschedule-requests.ts`

Gap: Native single-host held and released requests, message, one optional reminder, chosen expiry, unchanged booking identity and manage capability and UID, Google event and Meet update, request history and filters and invitee cut-off and cap bypass are implemented. Nonempty public and private stored answers and both existing guests now survive the request and invitee pick on a free, unapproved 60-minute booking; each guest receives one ordinary change notice without answers or manage authority, and replay adds no occurrence, notice or provider event. Reschedule-page integration and browser qualification remain held with the existing UI work. Roles and delegation, pool reassignment, Zoom, payment and approval combinations, timed workflows, wider webhook qualification and assigned-host Reply-To await OPER-001, TEAM-003, TEAM-007, MEET-001, EVENT-008, PAY-001, FLOW-001, API-002 and upstream NOTIFY-010 support, including the Base Managed Mail Reply-To boundary. Wider guest combinations remain under EVENT-009.

BOOK-015 is partial: Per-event-type invitee change cut-off.

Evidence: `tests/booking-wire/booking-policy-journey.mjs`, `tests/booking-wire/reschedule-request-journey.mjs`, `tests/booking-wire/paid-booking-policy-journey.mjs` (BOOK-015 paid invitee cut-offs refuse changes without effects while permitted changes and refunds succeed once, registered in `tests/payments-wire.test.mjs`); `tests/booking-wire/payment-terms-journey.mjs` (both native window_inside_cutoff configuration refusals)

Gap: Native separate cut-offs, reschedule cap, atomic typed refusals, terms and direct contact with invitee Reply-To are proved for free bookings; operators and active host requests bypass. Upfront-paid, unapproved single-host bookings now prove reschedule selection, reschedule commit and cancellation refusals inside 24 hours with unchanged booking authority, occurrence, history, reminders, calendar event and money; an equivalent booking outside the cut-off reschedules and a permitted free-window cancellation refunds once despite replay under PAY-003. Both native window_inside_cutoff configuration assertions remain. Open: hosted Contact the host sending and assigned-host Reply-To need Base Managed Mail Reply-To; booking, manage and editor UI and browser qualification, including adjacent money-window display; wider paid cap and host-request qualification, approval, deposit, tax, entitlement, saved-card-fee and multi-host combinations. Hosted contact still explicitly refuses with no queued mail; direct providers remain proved at the wire.

CAL-001 is partial: Calendar connections.

Evidence: `src/core/features/calendar-connection/service.ts`, `src/core/platform/calendar/google.ts`, `tests/lifecycle-journey.test.mjs`, `tests/providers-d1.test.mjs`

Gap: The cited paths cover part of the clause; the rest is still to build.

CAL-002 is done: Busy privacy.

Evidence: `tests/providers-d1.test.mjs`, `src/core/features/calendar-connection/busy-reader.ts`

Gap: None.

CAL-003 is done: Managed event.

Evidence: `tests/booking-wire.test.mjs`, `tests/providers-d1.test.mjs`, `tests/lifecycle-journey.test.mjs`, `evidence/contract/2026-10-17/CAL-003/`

Gap: None.

CAL-004 is done: Idempotent side effects.

Evidence: `tests/booking-wire.test.mjs`

Gap: None.

CAL-005 is done: Provider failure.

Evidence: `tests/booking-wire.test.mjs`

Gap: None.

CAL-006 is done: Connection health.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/export-restored-behavior.test.mjs`

Gap: None.

CAL-007 is done: Provider callbacks.

Evidence: `tests/deletion-ordering.test.mjs`, `tests/coordination.test.mjs`

Gap: None.

CAL-008 is done: External deletion and edits.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/booking-wire.test.mjs`

Gap: None.

CAL-009 is done: Calendar file.

Evidence: `tests/calendar-file.test.mjs`, `src/core/features/bookings/calendar-file.ts`

Gap: None.

CAL-010 is partial: Microsoft 365 and Outlook calendars.

Evidence: `tests/booking-wire.test.mjs` ("Native Google and Microsoft calendar lifecycles and Base SendGrid outbox preserve request-only scheduling"), `tests/booking-wire/microsoft-journey.mjs` (work and personal OAuth and calendar list; work-primary getSchedule and secondary calendarView busy privacy and fail-closed final checks; physical-event saved templates, attendee, manage link, lost-response retry, same-event reschedule and cancellation; pre-expiry subscription replacement and authenticated notifications; refused refresh and OAuth recovery; guarded provider switching), `tests/operator-access-migration.test.mjs` ("OPER-002 migration preserves prior operator identity, session and authored data until explicit removal": populated Google upgrade and Microsoft archive redaction), `migrations/core/0084_microsoft_calendar.sql`

Gap: "event create with a Teams meeting" remains unimplemented; only physical-location managed events are proven. Outlook.com personal busy reads remain unproven: the default-calendar getSchedule path supports work mailboxes only. "delta sync of an external deletion" and full external edit convergence remain unproven; missing-only Graph reads retain an unresolved deletion probe. "a tenant administrator's organization-wide consent lets a second user of that tenant connect without a consent prompt, and withdrawing it marks every connection in that tenant unhealthy" is unimplemented. Connections remain a deployment-selected singleton, with different-provider switching refused while calendar obligations remain. Graph retains its provider-assigned UID; equality with Dial's saved invitation UID and Microsoft-specific alert delivery are unproven. The Microsoft connect control is held in src/core/features/operators/ui/settings-page.tsx:94 in the active uip Settings round. Canonical setup does not yet declare Graph or CALENDAR_PROVIDER and Microsoft OAuth configuration. MEET-002 still owns a Teams link for a Google destination and EVENT-004 location gating; neither is built here.

CAL-011 is missing: iCloud and CalDAV calendars.

Evidence: None.

Gap: No implementing code yet. This provider owns CAL-003’s managed event guarantees: one event per booking with saved title/description templates, zoned times, stable UID, location and invitee, updated on reschedule and canceled with the booking; invitation links and wider template scope follow NOTIFY-009.

CAL-012 is missing: Busy-time copies across calendars.

Evidence: None.

Gap: No implementing code yet.

MEET-001 is missing: Zoom meetings.

Evidence: None.

Gap: No implementing code yet.

MEET-002 is missing: Microsoft Teams meetings.

Evidence: None.

Gap: No implementing code yet.

MEET-003 is missing: Other conferencing and readiness.

Evidence: None.

Gap: No implementing code yet.

MEET-004 is missing: Attendance facts from conferencing.

Evidence: None.

Gap: No implementing code yet.

PAY-001 is done: Paid bookings with Stripe.

Evidence: `tests/payments-wire.test.mjs`, `tests/booking-wire/payment-journey.mjs`, `tests/export-base-adoption.test.mjs`, `src/core/features/payments/`, `migrations/core/0068_stripe_payments.sql`, `evidence/contract/2026-10-21/PAY-001/`

Gap: A real Connect OAuth grant is not claimed: the fleet holds no Connect client ID (the test account has no Connect platform enabled, so the test-mode proof used the platform account through the Stripe-Account header) and Stripe-to-Dial webhook delivery to a deployed Worker is not observed; live ACH is unobserved. Refunds, deposits and fees now follow `PAY-003`, and tax, receipts and invoices `PAY-005`; packages and coupons, and reconciliation and disputes are carried by `PAY-004` and `PAY-006`, which each name this clause.

PAY-002 is missing: PayPal and Venmo.

Evidence: None.

Gap: No implementing code yet.

PAY-003 is done: Deposits, refunds and cancellation or no-show fees.

Evidence: `tests/payments-wire.test.mjs` ("PAY-003 deposits, refunds and cancellation or no-show fees move money once, only as shown", `tests/booking-wire/payment-terms-journey.mjs`), `tests/scheduling-report.test.mjs`, `tests/export-base-adoption.test.mjs`, `src/core/features/payments/`, `migrations/core/0069_deposits_refunds_fees.sql`, `scripts/verify-money-screens.mjs`

Gap: Built and proved with Stripe synthetic at the HTTP edge: event-type deposits (fixed or a percentage of each duration's price) with the balance paid through a 256-bit balance link (`AUTH-007`), a stated cancellation policy and late-cancellation and no-show fees shown before booking and on the manage page, an unchecked card consent recorded with its wording version, time and amounts, a card saved through Stripe Checkout (a SetupIntent when nothing is due at booking), automatic free-window refunds and late fees once, host full or partial refunds with a reason and no-show fees from the booking record, every movement with actor, amount, reason, time, Stripe reference and idempotency key, and fail-closed refusals when Stripe is not connected. A host-side cancellation (an operator from the booking record, the host's Google Calendar deletion or an expired host reschedule request) refunds everything captured in full once with no fee and voids the open balance Checkout or Stripe invoice; an operator refunds less or nothing only with a reason, which the invitee's cancellation mail states with the amount; a balance or invoice Stripe captured after the cancellation is recorded and refunded in full once. No real Stripe account or key was used: live refunds, off-session charges, invoice voids and Stripe's delivery of balance and invoice events to a deployed Dial are unobserved. A booking with no cancellation policy has no automatic refund or fee when the invitee cancels. The payment-terms journey also refuses consent after a fee edit, keeps pending refunds out of refunded totals, accepts a matching signed refund failure, recovers transient refund calls with their original key, and voids or refunds an invoice after a lost finalization response. A refused stale consent refreshes the displayed fees and clears its checkbox at 1440 and 390. Cancellation mail distinguishes a refund request from a completed refund; paid-invoice cancellations use the ledger-aware refund-choice form (`scripts/verify-money-screens.mjs`).

PAY-004 is partial: Packages, coupons and gift certificates.

Evidence: `tests/payments-wire.test.mjs` ("PAY-001 a paid booking confirms only after Stripe's signed event"), `tests/booking-wire/payment-entitlements-journey.mjs` (paymentEntitlements and paymentCoupons: signed package purchase, code and email redemption, named zero balance, cancellation restoration, gift expiry, membership renewal and paid recovery, exact coupon remainder and full-cover amounts, a 50-request one-use race, Checkout reservation release, concurrent webhook replay, incompatible payment-term refusals, purchaser erasure and refused issuance replay), `tests/booking-wire/payment-entitlements-screens.mjs` (host product forms; package, membership and gift purchase controls; code and email balance preview; exact coupon payment; host and manage balances, expiry and redemption history; captures at 1440 and 390), `tests/export-base-adoption.test.mjs` ("the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused"), `tests/person-erasure.test.mjs` ("native email preview is inert; one confirmation erases personal rows, private mail and capabilities while preserving a control person"), `migrations/core/0083_payment_entitlements.sql`, `migrations/core/0093_payment_coupons.sql`, `migrations/core/0094_coupon_issuance_receipts.sql`

Gap: Native coupons and all purchase, redemption, host Settings and manage screens are implemented and exercised. Conservative default: coupon issuance is owner-only through the existing native operator boundary; scoped delegation remains with `OPER-001` pending ct judgment. Credit combined with saved-card fees, tax or approval remains refused with credit_payment_terms_unsupported. Archives still refuse any populated credit catalog or ledger with archive-payment-entitlements-not-portable; portable credit restoration and its custody policy remain unbuilt. Stripe is synthetic at the HTTP edge; no live provider proof is claimed. Purchaser erasure cancels subscriptions, expires unpaid Checkout, removes booked and unbooked credit identities, retains named immutable-Checkout cleanup requests, and refuses old coupon issuance and signed-event replays.

PAY-005 is done: Sales tax, receipts and invoices.

Evidence: `tests/payments-wire.test.mjs` ("PAY-005 Stripe Tax shows and charges tax by address, and receipts and invoices carry matching amounts", `tests/booking-wire/payment-tax-journey.mjs`), `tests/export-base-adoption.test.mjs`, `src/core/features/payments/`, `migrations/core/0070_sales_tax_receipts_invoices.sql`, `scripts/verify-money-screens.mjs`

Gap: Built and proved with Stripe and Stripe Tax synthetic at the HTTP edge: a host turns on Stripe Tax and sets the business name in the payments settings; with tax on, the booking step takes a US billing address, shows Stripe Tax's sales tax before anything is held and refuses a confirmation whose tax differs from what was shown, and Checkout charges that tax as its own line (a deposit carries its share, the balance link the rest); a non-taxable address shows and charges none; every payment (upfront, deposit balance, invoice and saved-card fee) queues exactly one receipt with business name, amount, tax and Stripe reference to the invitee and the booking's host recipients only, with the receipt page and operator record showing the same figures; a host invoices an unpaid booking from its record on a Stripe-hosted invoice that only Stripe's signed `invoice.paid` marks paid, and issuing again returns the same invoice; refunds return tax in proportion; cancelling the booking voids its open invoice at Stripe, and an `invoice.paid` for a cancelled booking is recorded and refunded in full once (`tests/booking-wire/payment-terms-journey.mjs`). Dial stores tax amounts and the jurisdiction summary, never an address or card. No real Stripe account or key was used. Dial does not file Stripe Tax transactions, so the host's Stripe Tax reports do not list these charges; late-cancellation and no-show fees are charged as stated with no tax added. Invoices are issued from the record of an unpaid booking (operator-created or otherwise unpaid); a public priced event type cannot be booked as 'pay later by invoice'. Refusal of cancelled and upfront-paid bookings is asserted in `tests/booking-wire/payment-terms-journey.mjs`.

PAY-006 is partial: Payment reconciliation and accounting export.

Evidence: `tests/payments-wire.test.mjs` ("PAY-003/PAY-006 deposits, refunds, fees and reconciled accounting exports move or record money once, only as shown"), `tests/booking-wire/reconciliation-probes.mjs` (dashboard refund, dispute close, OAuth refusals, idempotent QuickBooks receipts and the sandbox API base; "PAY-006 erasure keeps reconciliation and export references only in anonymous audit"), `tests/export-base-adoption.test.mjs`, `scripts/verify-money-screens.mjs`, `evidence/contract/2026-10-26/PAY-006/qbo-sandbox.json` (sandbox export refused: custom transaction numbers disabled)

Gap: Default ADOPTED: CSV and anonymous QuickBooks Online receipts against a host-mapped income account; exports require a USD company and custom transaction numbers. Setting QBO_ENVIRONMENT to sandbox sends accounting calls to Intuit's sandbox base, which development keys require; this is asserted at the synthetic edge only, and no sandbox export has run. Tax-bearing receipts fail closed until accounting tax mapping is built. Xero is unbuilt. Pantry has no documented sales-receipt receiving door and stays link-only. No real provider call or consent was used; live captures, accounting exports and deployed webhook delivery are unobserved.

PAY-007 is done: Priced and saved-card-fee approval.

Evidence: `tests/approval-screens.test.mjs` (single and combined approval screens share one existing browser at 1440 and 390), `tests/booking-wire.test.mjs` (EVENT-008/PAY-007 approval requests authorize shown terms and confirm only after host approval and signed capture; single and combined upfront/deposit labels 1–9), `tests/booking-wire/paid-approval-journey.mjs`, `tests/booking-wire/paid-approval-combined.mjs`, `tests/booking-wire/paid-approval-combined-window.mjs`, `tests/booking-wire/paid-approval-movements.mjs`, `tests/export-base-adoption.test.mjs`, `tests/booking-wire/paid-approval-screens.mjs` (shared Verify browser, 1440/390), `migrations/core/0075_paid_approval.sql`, `ERASURE.md`

Gap: Upfront, deposit, free saved-card and combined priced/deposit-plus-fee requests have public-door assertions for all nine sentence labels. Combined requests manually authorize only the shown amount and complete a distinct SetupIntent on the consented Checkout card, bound to its frozen terms, before any host decision. An incomplete consent stage is unapprovable; lost responses reconcile with the original operation key, and an expired or refused setup cancels any pending challenge, voids the authorization and detaches the card before releasing the claim and sending one notice. Approval captures only the frozen total; only matching signed capture confirms once. Decline, expiry and host cancellation void and detach once; deposit balance links follow signed capture. Stale full prices, including an unchanged fixed deposit, and stale fee consent refuse before Stripe writes. Authorizations, captures, voids, detachments, fees and refunds retain actor, amount, reason and processor reference. Combined erasure lists void, detach and Customer anonymization in its receipt; historical archive commands remain inert. Stripe is synthetic at the HTTP edge; no real provider call or consent was used. Live captures, voids and deployed webhook delivery remain unobserved.

REQUEST-001 is done: Compose.

Evidence: `tests/requests.test.mjs` ("reviewed alternative request flows through private handling and per-event mail routing"), `src/core/features/availability-requests/service.ts`

Gap: None.

REQUEST-002 is done: Submit.

Evidence: `tests/requests.test.mjs` ("reviewed alternative request flows through private handling and per-event mail routing")

Gap: None.

REQUEST-003 is done: Operator workflow.

Evidence: `tests/requests.test.mjs` ("reviewed alternative request flows through private handling and per-event mail routing"), `tests/operator-creation-recovery.test.mjs`

Gap: Role refusals carried by `OPER-001`.

REQUEST-004 is done: Routing.

Evidence: `tests/requests.test.mjs` ("reviewed alternative request flows through private handling and per-event mail routing"), `src/core/features/availability-requests/repository.ts`, `src/core/features/event-types/ui/request-routing-fields.tsx`

Gap: None.

REQUEST-005 is done: Invitee updates.

Evidence: `tests/requests.test.mjs` ("reviewed alternative request flows through private handling and per-event mail routing")

Gap: None.

NOTIFY-001 is done: Booking confirmation.

Evidence: `tests/booking-wire/correspondence-journey.mjs`, `tests/booking-wire.test.mjs`, `tests/booking-axe/confirmation-settings.mjs`, `tests/mail-preferences.test.mjs` ("per-operator booking mail respects saved delivery preferences and recipient scope across restart"), `tests/lifecycle-journey.test.mjs`

Gap: Per-event templates and default-on invitee switch ship. Only a successful calendar invitation suppresses unsent Dial confirmation; absent/failed calendar delivery still sends it. Suppressed mail is labeled Not sent. Provider invitations now carry NOTIFY-009’s default-on invitation manage link; sessionless requests rotate and email the replacement only to the stored invitee and audit rotation, with the earlier-link notice in page and email.

NOTIFY-002 is done: Link completion.

Evidence: `tests/booking-wire.test.mjs`, `tests/providers-d1.test.mjs`

Gap: None.

NOTIFY-003 is done: Reminders.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/coordination.test.mjs`, `src/core/features/bookings/reminder-commands.ts`

Gap: Single-host recipients; two-host scoping is `NOTIFY-008`.

NOTIFY-004 is done: Changes.

Evidence: `tests/lifecycle-journey.test.mjs`, `tests/move-in-catch-up.test.mjs`

Gap: Single-host recipients; two-host scoping is `NOTIFY-008`.

NOTIFY-005 is done: Delivery failure.

Evidence: `tests/managed-mail.test.mjs`, `tests/lifecycle-journey.test.mjs`, `tests/booking-wire.test.mjs`

Gap: Retry-After is clamped to one hour from the first attempt; up to five retries are due by that deadline, with remaining retries immediately due at the deadline and late work final. Permanent failures and bounces retain typed reasons and safe resend.

NOTIFY-006 is partial: No mail loops.

Evidence: `tests/deploy-adoption.test.mjs`, `tests/mail-readiness-workerd.test.mjs`

Gap: Verified sending and ignored inbound mail ship; ordinary invitee mail lacks the assigned-host Reply-To, per-event No-reply choice and required replies-not-received notice.

NOTIFY-007 is done: Connection alerts.

Evidence: `tests/lifecycle-journey.test.mjs`, `scripts/lifecycle/connection-alert-timing.mjs`

Gap: Single-host: every operator is an owner.

NOTIFY-008 is done: Notification recipients.

Evidence: `src/core/features/delivery/booking-mails.ts`, `tests/mail-preferences.test.mjs` ("per-operator booking mail respects saved delivery preferences and recipient scope across restart"), `tests/booking-wire.test.mjs`

Gap: None.

NOTIFY-009 is partial: Invitation and message templates.

Evidence: `tests/booking-wire/correspondence-journey.mjs`, `tests/booking-wire/invitation-manage-journey.mjs`, `tests/booking-axe/invitation-manage.mjs`, `tests/booking-wire/reschedule-request-journey.mjs`, `src/core/features/event-types/ui/correspondence-editor.tsx` ; `tests/booking-wire.test.mjs` — "saved calendar correspondence and scoped invitation actions on Google and Microsoft", `tests/booking-wire/calendar-correspondence-journey.mjs` (exact saved title, host-name refresh and time-bearing description on both provider creates and updates; link-on and link-off creation and reschedule; stable event identity, private-answer and manage-capability exclusion, once-only event and mail delivery), `tests/booking-record.test.mjs` (Chromium editor and public action steps), `tests/export-restored-behavior.test.mjs` (per-event direct-link option round-trip)

Gap: Native per-event calendar and invitee confirmation/change/cancellation/reminder/request/request-reminder templates, escaped previews, named unknown/private-variable refusal, duplication and deleted-offer retention. Default-on invitation manage capabilities with a per-event toggle now email a replacement link only to the stored invitee, refuse earlier manage links and audit rotation; both email and sessionless page disclose that earlier links no longer work. Unknown/forged links return 404 and expired/canceled links return 410 without booking details. The per-event direct-link option and preview are implemented. Local workerd exposes only the event name, time and host on each step, rejects cross-use of the actions and selections, and invalidates both links when the booking moves. Google and Microsoft calendar descriptions and the current ICS download use the same occurrence-scoped pair, and direct mail attachments include the initial pair. Chromium follows each step as a signed-out visitor. Managed team/locale templates, iCloud delivery, workflow confirmation suppression and From/Reply-To preview remain open. This clause owns CAL-003’s direct Reschedule/Cancel links and template scope beyond native Google, including other providers and managed team/locale templates.  Native two-provider calendar title and time-bearing description proof is complete, including the invitation-link toggle on creation and reschedule. Held: UI and browser qualification, managed team and locale templates, direct Reschedule and Cancel capabilities, workflow confirmation suppression, From and Reply-To preview, and remaining provider-template scope. CAL-010 and CAL-011 custody, MEET-002 and CAL-012 prerequisites, and release prerequisites are unchanged.

NOTIFY-010 is missing: Reply-To and sender identity.

Evidence: None.

Gap: No implementing code yet.

FLOW-001 is partial: Workflow builder.

Evidence: `src/core/features/bookings/reminder-commands.ts`, `src/core/features/delivery/booking-mails.ts`, `tests/coordination.test.mjs`, `tests/lifecycle-journey.test.mjs`; `tests/workflow-duplication.test.mjs` — "owner duplication copies attached workflow configuration independently without history or implicit sends": native owner-session draft duplication preserves enabled and disabled attachments with fresh rule identities, excludes removed rules and source runs, copies no booking or outbound command, refuses anonymous and revoked sessions without writes, permits independent edits and sends once for a later eligible copy booking while retaining active-owner admission; `tests/export-base-adoption.test.mjs` — "the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused": copied workflow configuration restores disabled with no execution receipts.; `tests/custom-booking-reminders.test.mjs`, `tests/booking-axe/custom-reminder.mjs`

Gap: The native owner editor attaches one configurable pre-meeting invitee email to an event type. It previews the current booking time in the locked zone where applicable and lists recent delivery outcomes. Booking and rescheduling schedule durable occurrence-specific commands. Cancellation and disabling skip queued commands. Repeated Cron and Queue passes after a transient throttle yield one accepted send. Event duplication copies configuration with an empty run log. Archive restore retains the configuration disabled and preserves historical run facts without replay authority. Held: the broader workflow builder UI, additional triggers, actions and recipients, multiple event and team attachments, delegated permissions, built-in reminder.schedule.v1 integration, the 2-hour SMS and 1-day-after actions, the full variable set, unsubscribe capabilities, and assigned-host From and Reply-To and connected-Gmail sending under NOTIFY-010. The statuses and evidence of FLOW-002, FLOW-006, API-001, AUTH-008, DATA-002 and DATA-004 remain in their own rows.

FLOW-002 is missing: SMS reminders and confirmations.

Evidence: None.

Gap: No implementing code yet.

FLOW-003 is partial: Post-meeting follow-ups.

Evidence: `tests/workflow-follow-up.test.mjs`, `tests/booking-record.test.mjs`, `tests/export-base-adoption.test.mjs`

Gap: The owner can schedule one custom email per event type, include links in its message and require attendance. Automatic per-booking balance links and assigned-host sender identity remain under PAY-003 and NOTIFY-010.

FLOW-004 is partial: No-show handling.

Evidence: `tests/no-show-rebooking.test.mjs`, `tests/booking-axe.test.mjs`, `tests/export-base-adoption.test.mjs`, `src/core/features/workflows/no-show-repository.ts`, `migrations/core/0111_no_show_rebooking.sql`

Gap: The per-event rebooking email is proven on the local Worker with a synthetic mail provider. No-show SMS, CRM updates, host tasks, provider attendance confirmation, and deposits for repeated no-shows remain open.

FLOW-005 is partial: Host notifications in Slack and Microsoft Teams.

Evidence: `tests/booking-wire.test.mjs` ("NOTIFY-001/NOTIFY-009/AUTH-007: production Google lifecycle and Base SendGrid outbox run on native D1; request-only needs no Google connection", `tests/booking-wire/notice-journey.mjs`), `tests/booking-record.test.mjs` (OPER-004 booking record journey), `scripts/verify-booking-record.mjs`, `tests/booking-axe/notice-settings.mjs`, `tests/export-base-adoption.test.mjs`

Gap: Default ADOPTED: owner-configured workspace notices; Teams uses a sealed Workflows URL. Routed-unbooked notices wait for ROUTE-001 and team scope waits for TEAM-002. Ambiguous remote sends are recorded outcome unknown and never automatically replayed. Teams Workflows supplies no deletion authority or downstream message receipt; person erasure reports pending manual cleanup. No real provider call or consent was used; live Slack/Teams posts and deployed webhook delivery are unobserved.

FLOW-006 is missing: RER Managed SMS.

Evidence: None.

Gap: No implementing code yet.

CLIENT-001 is partial: Client records.

Evidence: `tests/person-erasure.test.mjs` ("native email preview is inert; one confirmation erases personal rows, private mail and capabilities while preserving a control person"), `tests/booking-axe/client-records.mjs`, `tests/booking-axe/remembered-client.mjs`, `tests/erasure/remembered-details.mjs`, `src/core/features/clients/`; `tests/client-guest-history.test.mjs` ("guest clients keep distinct booking history, annotations and private remembered-details authority through merges"); `tests/export-base-adoption.test.mjs` ("the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused")

Gap: The Bookings Clients workspace groups folded primary-invitee emails, shows viewer-zone history, answers, attendance, read-only payments and booking fields, and opens the exact OPER-004 record. Operator merges preserve booking rows, retain aliases, notes and client text fields, and record the actor; erasure removes the full alias scope. A stored-address-only mailed capability fills saved name, email, phone and answers for one published event after explicit use, once within 15 minutes; requests acknowledge uniformly with a one-minute mail guard. Unbuilt: guest-only, pending-approval and alternative-request histories; shared typed client-field definitions and editing; across-host history (`TEAM-001`), packages (`PAY-004`), SMS consent (`FLOW-002`) and role scope (`OPER-001`).

REPORT-001 is partial: Scheduling analytics.

Evidence: `tests/scheduling-report.test.mjs`, `tests/review/report-month.ts`, `src/core/features/reports/`, `src/core/features/bookings/ui/scheduling-report.tsx`, `scripts/verify-report-screens.mjs`, `tests/external-routing.test.mjs` ([ROUTE-005])

Gap: Built for today's single-host install and proved on a seeded month: bookings created, rescheduled and canceled with reasons, no-show and attendance rates, lead time, popular days and hours in the host's zone across a daylight-saving change, bookings by the UTM and source values of `LINK-003` and by chosen duration (`EVENT-011`), and revenue, fees and refunds, each figure stating its definition and drilling through to exactly the bookings it counts; imported move-in bookings count by their source creation time and start and are shown separately. Open: choosing a host or a team (calendar-free hosts and team pages do not add host or team report filtering); routing drill-through to individual submissions and bookings (`ROUTE-001`), with aggregate conversion counts available under `ROUTE-005`; round-robin distribution (`TEAM-004`); a member seeing only their own figures (every operator is an owner until `OPER-001`, so that step is not claimed). Revenue, fees, refunds and net read `PAY-001` payments and `PAY-003` money movements.

REPORT-002 is partial: Host calendar view and booking workspace.

Evidence: `src/core/features/bookings/ui/calendar-workspace.tsx`, `src/core/features/bookings/ui/calendar-grid.tsx`, `tests/bookings-filters.test.mjs` ("the operator booking route combines every filter and searches literal case-insensitive name and email substrings"; "payment-state filters select exact booking identities and totals before combined filters and pagination without money writes"), `tests/booking-axe/calendar.mjs`

Gap: Day, week and month share the list query, filters and paginated identity set in the viewer profile zone. Attendance filters are applied before count and pagination; the real single host is shown. Native and browser journeys cover the March spring-forward and February/March/April edges, imported placement, keyboard record opening and a real reschedule moving the calendar entry; month is an agenda at mobile width. Open: payment-state filtering, repeated-hour display proof, team filters, member columns and multi-host role scope. The complete mixed-subject acceptance sentence remains intact under ct’s conditional verbatim-carve form.

REPORT-003 is partial: Exports and scheduled reports.

Evidence: `tests/report-schedules.test.mjs`: native owner routes, member refusal, clocked Cron, captured email for both cadences, exact filters and periods, one send per recipient, disabling before a due or queued send, erasure of a departing member’s selection, and atomic dispatch when another schedule fails, and coordination of encoded disable paths. `tests/export-base-adoption.test.mjs`: archived configuration and recipients round-trip disabled, and restore refuses active schedules. `scripts/verify-report-screens.mjs`: create and disable from the scheduling report at desktop and mobile widths. `tests/report-booking-csv.test.mjs` and `tests/report-booking-csv/lifecycle.mjs`: filtered owner booking CSV, pagination, CSV safety, session refusal and erasure. `tests/report-booking-csv.test.mjs` — owner CSV exports every filtered booking safely without changing booking, delivery or accounting custody: native HTTP filters, 503 matches beyond display pagination, Unicode and CSV escaping, literal spreadsheet cells, capability and credential exclusion, anonymous and revoked-session refusal, unchanged product rows.; `tests/report-booking-csv/lifecycle.mjs`; a publicly confirmed booking exports without capabilities, person erasure removes it, and replaying its captured confirmation restores no booking or CSV data while control bookings remain.; `tests/report-booking-question.test.mjs` — a native invitee or operator creates a booking with a configured choice, the owner list and CSV match its stable value before pagination, and only an explicitly chosen non-private question is included in the CSV. `tests/report-booking-csv.test.mjs` — owner CSV exports every filtered booking safely without changing booking, delivery or accounting custody: native HTTP filters, 503 matches beyond display pagination, Unicode and CSV escaping, literal spreadsheet cells, capability and credential exclusion, anonymous and revoked-session refusal, unchanged product rows.; `tests/report-booking-csv/lifecycle.mjs`; a publicly confirmed booking exports without capabilities, person erasure removes it, and replaying its captured confirmation restores no booking or CSV data while control bookings remain. `tests/booking-choice-report.test.mjs` checks the opt-in choice column and its private-question refusal.

Gap: Owners can schedule and disable filtered summaries for selected active workspace members from the scheduling report. Owner booking CSV works. Open: CSV for clients, routing submissions and payments, role-scoped exports, and schedule management scoped to admins and team managers. The native owner booking CSV is implemented, including the opt-in choice column. Client, routing and payment CSVs, member and team role scope, and scheduled reports remain open. Historical privacy and current question visibility both gate the filtered choice values.

API-001 is partial: Public REST API.

Evidence: `tests/operator-auth-boundary.test.mjs` — direct Base administrative aliases cannot mutate authority and fixture capture never returns stale or unrelated mail; `tests/public-api/journey.mjs` — machineCredentialJourney.

Gap: Current native resource families, routing submissions, booking lifecycle, cursor pages, durable write replay, credential limits and an OpenAPI document are qualified. Workflows currently provide explicitly enabled booking-created invitee email only; broader triggers and actions, paid and approval continuation, and native multi-host qualification remain. The owner-only machine grant and explicit workflow scope retain the conservative standing policy pending judgment.

API-002 is done: Webhooks.

Evidence: Native registration: `tests/booking-wire.test.mjs` — "signed webhooks deliver native facts once, retry for 24 hours and stop after deletion or erasure". Point 1: `tests/booking-wire/webhook-journey.mjs` — webhookJourney, each native event and CAL-006 health fact once with an independently verified HMAC. Point 2: `tests/booking-wire/webhook-retries.mjs` — webhookRetries, scheduled 500 retry succeeds once. Point 3: `tests/booking-wire/webhook-retries.mjs` — webhookRetries, manual redelivery preserves the event ID and body. Point 4: `tests/booking-wire/webhook-journey.mjs` — webhookJourney, all UTM and source values. Point 5: `tests/booking-wire/webhook-journey.mjs` — webhookJourney, chosen 60-minute duration. Point 6: `tests/booking-wire/webhook-retries.mjs` — webhookRetries, deleted subscriptions receive nothing, including pending DNS. The same journey proves removed event destinations and queued poll votes, refused non-owner mutations and erased replay. `tests/webhook-settings.test.mjs` — "webhook Settings creates and deletes subscriptions and shows signed delivery status at desktop and phone widths". `tests/archive-prior-release.test.mjs` — "a backup made by the listed release restores through rer import with every archived value and file, under either migration ledger". `tests/custom-fields.test.mjs` — "native session protects annotations; export restore preserves values and erasure cascades without leaking public data". `tests/export-base-adoption.test.mjs` — "the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused" (disabled secretless subscriptions and historical delivery). `tests/your-hours.test.mjs` — "an install at main's schema with the demo's three events takes the update: the kickoff's hours become yours and every event offers the same week" (historical schema remains compatible). `tests/archive/poll-upgrade.mjs` — pollUpgrade preserves every prior row while replaying dependent migrations after the poll tables. Receiver retention: `docs/WEBHOOKS.md`.

Gap: None.

API-003 is missing: Machine-credential booking API.

Evidence: None.

Gap: No machine credential, scoped bearer door, per-event-type or per-calendar scope, rotation, machine actor in history, notices or audit, scoped webhook subscription or replay, or archive handling of credentials ships; AUTH-008, API-001 and API-002 are themselves unbuilt, so this clause builds on them and proves its door only once those exist.

INTEG-001 is missing: Zapier, Make and Crank.

Evidence: None.

Gap: No implementing code yet.

INTEG-002 is missing: HubSpot.

Evidence: None.

Gap: No implementing code yet. The phone question's normalized E.164 value maps to the CRM phone field (`EVENT-003`).

INTEG-003 is missing: Salesforce.

Evidence: None.

Gap: No implementing code yet. The phone question's normalized E.164 value maps to the CRM phone field (`EVENT-003`).

INTEG-004 is missing: Orbit and Pipedrive.

Evidence: None.

Gap: No implementing code yet. The phone question's normalized E.164 value maps to the CRM phone field (`EVENT-003`).

INTEG-005 is missing: Calendar and conferencing marketplace presence.

Evidence: None.

Gap: No implementing code yet.

INTEG-006 is done: Analytics and conversion tracking.

Evidence: `tests/booking-wire.test.mjs` — "booking analytics emits configured events once and stays silent without tags at desktop and mobile", `tests/booking-axe/analytics.mjs` (GA4 events once, unconfigured silence, tag controls, privacy notice and sandboxed vendor context at 1440 and 390); `tests/booking-wire.test.mjs` — "configured booking analytics uploads click-only conversions once and honors revoked or erased authority", `tests/booking-wire/analytics-journey.mjs` (Google and LinkedIn click IDs without answers, retries and replay, disconnect and erasure); `tests/export-base-adoption.test.mjs` — "the actual Base cancellation ledger survives the full populated census and unknown future schema remains refused" (credentials require reconnect and restored conversions stay historical); `tests/archive-prior-release.test.mjs` — "a backup made by the listed release restores through rer import with every archived value and file, under either migration ledger"; `RULINGS.md` RL-1 records future routing-form inheritance.

Gap: None.

INTEG-007 is missing: Intercom.

Evidence: None.

Gap: No implementing code yet.

INTEG-008 is missing: Microsoft Dynamics 365 Sales.

Evidence: None.

Gap: No implementing code yet. The phone question's normalized E.164 value maps to the CRM phone field (`EVENT-003`).

DATA-001 is done: Export contents.

Evidence: `tests/export-base-adoption.test.mjs`, `tests/export-redaction.test.mjs`, `tests/export-restored-behavior.test.mjs`, `tests/local-setup-journey.test.mjs`

Gap: None.

DATA-002 is partial: Destructive personal erasure.

Evidence: `tests/person-erasure.test.mjs`, `tests/import-custody-erasure.test.mjs`, `ERASURE.md`

Gap: Owner case; role scope missing.

DATA-003 is done: Move-in import.

Evidence: `tests/move-in-runtime.test.mjs`, `tests/move-in-catch-up.test.mjs`, `tests/move-in-browser.test.mjs`, `tests/move-in-portability.test.mjs`, `tests/move-in-download.test.mjs`

Gap: None.

DATA-004 is done: Full-scope portability and erasure.

Evidence: `tests/export-base-adoption.test.mjs`, `tests/person-erasure.test.mjs`, `ERASURE.md`; Verify 39673090704 and Run site 39673090829 success on f553bfdc224bc544d74f68a5aaa7eca63ed3b322

Gap: Classification gate and current-kind round trip asserted. Target kinds carried by `DATA-005`–`DATA-008`.

DATA-005 is partial: Target record kinds in the archive.

Evidence: `tests/export-base-adoption.test.mjs`, `tests/archive/client-upgrade.mjs`, `tests/archive/poll-upgrade.mjs`, `tests/archive/payment-erasure-upgrade.mjs`

Gap: Host profiles, schedules, guests, payment references and both phone carriers round-trip. The client landing adds profiles, aliases, notes and text fields; this poll landing adds polls, candidates, participants and votes. Saved-details and poll capabilities and hashes are excluded, mail links scrubbed, and restored polls are closed with no live hold or participation authority. The c12 port adds processor facts and accounting export receipts, workspace notice destinations, delivery outcomes and anonymous erasure requests. Accounting and notice credentials/OAuth states are excluded, destinations require reconnect and restored commands cannot execute. Weekly-series membership round-trips with the bookings it links. Other recurrence modes, seats and remaining target kinds await their feature clauses. Host profiles, schedules, guests, payment references and both phone carriers round-trip. Conditional routing form configurations and submission outcomes round-trip, with submission and booking handoff capabilities excluded. The client landing adds profiles, aliases, notes and text fields; this poll landing adds polls, candidates, participants and votes. Saved-details and poll capabilities and hashes are excluded, mail links scrubbed, and restored polls are closed with no live hold or participation authority. The c12 port adds processor facts and accounting export receipts, workspace notice destinations, delivery outcomes and anonymous erasure requests. Accounting and notice credentials/OAuth states are excluded, destinations require reconnect and restored commands cannot execute. Seats, recurring series and other target kinds await their feature clauses.

DATA-006 is partial: Target personal rows in erasure.

Evidence: `tests/person-erasure.test.mjs` ("native email preview is inert; one confirmation erases personal rows, private mail and capabilities while preserving a control person"), `tests/erasure/remembered-details.mjs`, `tests/export-base-adoption.test.mjs`

Gap: The combined native journey removes guest rows, phone answers and invitee-phone locations, merged client records, every alias, notes, text fields and saved-details links, while control booking, guest and client histories stay unchanged and identity-free merge audit remains. The same journey now removes the person’s poll votes, participant and token rows and private invitation mail; a changed vote invalidates an older erasure preview, and the control participant remains byte-identical. Phone, client and poll carriers round-trip. Open: SMS consent rows (`FLOW-002`) are unbuilt.

DATA-007 is done: Processor deletion requests.

Evidence: `tests/payments-wire.test.mjs` (PAY-003 deposits, refunds and cancellation or no-show fees move money once, only as shown; DATA-007 processor requests match Stripe and calendar outcomes), `tests/booking-wire/payment-erasure-probes.mjs`, `tests/person-erasure.test.mjs` (native email preview is inert), `tests/export-base-adoption.test.mjs` (the actual Base cancellation ledger survives the full populated census), `scripts/verify-payment-erasure-screens.mjs` (runPaymentErasureScreens, shared Verify browser), `migrations/core/0076_processor_erasure_requests.sql`, `ERASURE.md`

Gap: Today’s connected Stripe and calendar cleanup is listed per request, with processor reference and completed, pending or named failed result. Known Customers are anonymized, saved cards detached, and calendar events cancelled; native probes compare the receipt with the exact HTTP requests, preserve a control person, and assert refusal, retry, duplicate erasure and known-zero Customer creation. Preview and Settings completion lists run at 1440 and 390 with no serious axe finding or overflow. Default ADOPTED: anonymize Customers, retaining only anonymous cleanup lookup references after local erasure. Existing Checkout email cannot be edited or erased through the Session API and stays explicitly pending with no invented request; ambiguous historical Customer creation stays unobserved. PayPal and Venmo remain with `PAY-002`, which does not yet connect either processor. Providers are synthetic at the HTTP edge; no real provider call or consent was used. Live anonymizations and deployed webhook delivery remain unobserved.

DATA-008 is missing: CRM deletion requests.

Evidence: None.

Gap: No CRM integration exists.

MIGRATE-001 is partial: Calendly move-in, connected.

Evidence: `src/core/features/move-in/service.ts`, `src/core/features/move-in/map-events.ts`, `scripts/move-in/download-calendly.mjs`, `tests/move-in-runtime.test.mjs`, `tests/move-in-catch-up.test.mjs`

Gap: The cited paths cover part of the clause; the rest is still to build.

MIGRATE-002 is partial: Acuity Scheduling move-in.

Evidence: Synthetic appointments CSV preview, silent apply, idempotent replay and undo via `tests/move-in-acuity.test.mjs` and `tests/move-in-browser.test.mjs`.

Gap: API key and OAuth, calendar-to-host mapping, availability, full type and form setup, client and entitlement records, payment state and catch-up remain.

MIGRATE-003 is missing: Microsoft Bookings move-in.

Evidence: None.

Gap: No implementing code yet.

MIGRATE-004 is done: Cal.com, SavvyCal, Doodle and generic move-in.

Evidence: `tests/move-in-download.test.mjs`: "scheduler captures and CSV or calendar templates preview losses, import silently, undo and fence erased or revoked replays" proves Cal.com, SavvyCal, CSV and calendar imports, every declared loss, silence, exact-byte custody, undo, erasure and revoked-session refusal; "scheduler API connection uses native authority and refuses member captures and CSV previews without writes" proves read-only captures, owner and admin import, member 403 refusals and no writes. `tests/move-in-browser.test.mjs`: "real hydrated move-in journeys and axe at 1440 and 390 cover reports, choices, apply, booking occupancy and undo" with `scripts/move-in-browser-schedulers.mjs` proves Settings, CSV and calendar preview, apply, booking, undo and guides. `tests/move-in-runtime.test.mjs`: "saved API previews are inert; authenticated D1 apply resumes cold, reconciles, reimports, reverses and fences revocation" proves the inherited DATA-003 custody and reversal rules.

Gap: None.

MIGRATE-005 is partial: Cutover and old links.

Evidence: `src/core/features/move-in/switch-over.ts`, `tests/move-in-catch-up.test.mjs`, `tests/move-in-browser.test.mjs`

Gap: The cited paths cover part of the clause; the rest is still to build.

CUSTOM-001 is done: Operator annotations.

Evidence: `tests/custom-fields.test.mjs`

Gap: Role refusals carried by `OPER-001`.

CUSTOM-002 is done: Annotation privacy and portability.

Evidence: `tests/custom-fields.test.mjs`

Gap: None.

AGENT-001 is missing: Agent authority, limits and audit.

Evidence: None.

Gap: No implementing code yet.

AGENT-002 is partial: Exception negotiator.

Evidence: `tests/booking-wire.test.mjs` — "hosts approve and email only selected request times and the booked link releases unused holds".

Gap: The single-host Requests inbox suggests up to three options in the invitee’s windows for free, automatic one-on-one events, flags published-hours exceptions, and emails only approved options on a private link held for up to 24 hours. Reply and urgent-routing triggers, movable holds and travel-aware decisions, delegated agent grants and multi-host negotiation remain open.

AGENT-003 is partial: Unanswered-thread follow-up.

Evidence: `tests/booking-wire.test.mjs` (`[AGENT-003]`), `tests/offered-times.test.mjs`, `tests/export-base-adoption.test.mjs`

Gap: The standalone offered-times panel can email an offer and opt into follow-ups after two and five days while the offer is open and still has future times. Late sends preserve the spacing, and a failed delivery stops later follow-ups. Booking stops later sends. Declining releases holds and queues one notice for the sending host. Recipient erasure removes the offer capability and queued mail. Archives preserve offer history with no live capabilities or pending sends. Other thread types, custom grants, inbound replies and host notices for other stop reasons remain outstanding.

AGENT-004 is partial: Calendar drift reconciler.

Evidence: `src/core/features/bookings/calendar-reconciliation.ts`, `src/core/features/calendar-connection/external-sync.ts`, `tests/booking-wire.test.mjs`; `tests/booking-wire/google-duplicate-recovery-journey.mjs` — Google owned outage duplicates recover only for a current authorized booking and verified provider pair

Gap: Native recovery of a current authorized Google upsert for a single-host, free, unapproved fixed-location booking without guests removes one exhaustively identified owned duplicate and verifies the deterministic canonical event; ambiguous markers, facts, pagination, ETags and stale or archived commands refuse cleanup. Continuous and autonomous reconciliation with AGENT-001 grants, approvals, pause and ADMIN-002 audit integration, held UI qualification, Zoom recreation and link-ready mail, external-edit proposals and approved adoption, broader attendee, conference, account and host drift, revoked-token and lapsed-subscription handling remain unproved. Existing API and payment custody, CAL-010 and CAL-011 custody, MEET-002 and CAL-012 prerequisites and release holds remain unchanged.

AGENT-005 is missing: Meeting happened check.

Evidence: None.

Gap: No agent evidence assembly, attendance proposals or host-confirmation flow ships; BOOK-011 supports manual attendance marks only.

AGENT-006 is missing: No-show recovery.

Evidence: None.

Gap: No implementing code yet.

AGENT-007 is missing: Meeting follow-through.

Evidence: None.

Gap: No implementing code yet.

AGENT-008 is partial: Pre-meeting brief.

Evidence: `src/core/features/bookings/pre-meeting-brief.ts`, `src/agent-door/booking-tools.ts`, `tests/agent-door/pre-meeting-brief-journey.mjs`, `tests/move-in-portability.test.mjs`

Gap: The booking record and agent tool cite permitted intake, missing answers and recent primary-invitee Dial appointments. A brief-only grant omits previous appointments. Intake is reported as unavailable for moved-in bookings and when the event type has been removed. Follow-through, routing and CRM sources and approved requests for missing materials remain open.

AGENT-009 is missing: Scheduling assistant in email threads.

Evidence: None.

Gap: No implementing code yet.

AGENT-010 is missing: Flexible holds and availability tuning.

Evidence: None.

Gap: No implementing code yet.

AGENT-011 is missing: Voice booking through a contracted provider.

Evidence: None.

Gap: No implementing code yet.

BASE-AGENT-001 is missing: One MCP door per seed.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-002 is missing: The seed's jobs are tools, through the UI's own actions.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-003 is partial: Records are resources.

Evidence: `agent-surface.json`, `src/agent-door/README.md` (core declaration; complete family proof remains outstanding)

Gap: 2026-10-29: resources; resourceRefresh not declared in the door (core subset, 2026-10-29).

BASE-AGENT-004 is missing: Business identity and short-lived, audience-bound tokens.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-005 is missing: An agent acts as a person in a role, never more.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-006 is missing: Every action declares its risk class.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-007 is missing: The company's policy decides, at one chokepoint.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-008 is missing: Truthful attribution.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-009 is missing: Every agent action is audited with its class and decision.

Evidence: None.

Gap: Not yet judged through this seed's own doors.

BASE-AGENT-010 is partial: Agents can follow changes.

Evidence: `agent-surface.json`, `src/agent-door/README.md` (core declaration; complete family proof remains outstanding)

Gap: 2026-10-29: CORE `dial.events.list` declares the built-in retained-event reader; complete product change feeds, subscriptions and signed webhook delivery remain unproven.

BASE-AGENT-011 is partial: Limits are policy, and Pause stops everything.

Evidence: `agent-surface.json`, `src/agent-door/README.md` (core declaration; complete family proof remains outstanding)

Gap: 2026-10-29: timedLifecycle; queuedLifecycle not declared in the door (core subset, 2026-10-29).

BASE-AGENT-012 is partial: Writes are idempotent and conflict-safe.

Evidence: `agent-surface.json`, `src/agent-door/README.md` (core declaration; complete family proof remains outstanding)

Gap: 2026-10-29: queuedLifecycle not declared in the door (core subset, 2026-10-29).

BASE-AGENT-013 is partial: Manifest, docs and the conformance journey.

Evidence: `agent-surface.json`, `src/agent-door/README.md` (core declaration; complete family proof remains outstanding)

Gap: 2026-10-29: CORE `dial.events.list` is declared; complete events/subscriptions; resources; multiSponsor; mailEdges; resourceRefresh; timedLifecycle; dualHost; ownerNativeAdministration; queuedLifecycle not declared in the door (core subset, 2026-10-29).

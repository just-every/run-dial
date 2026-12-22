# API credentials and connected apps

Owners create API access in Settings. Choose a personal token, a machine application or a delegated application, select only the required actions, choose the workspace or a host, and set an expiry. Store the secret in the integration's private secret store. It appears once; refreshing the page cannot retrieve it. The issued-access list shows expiry, last use and revoked state. Revocation stops the next request.

An owner can invite an API administrator from Workspace access in Settings. This native administrator can issue and revoke credentials and register applications using the authenticated credential routes. Workspace pages, archives, erasure and role changes remain owner-only until the broader workspace roles experience ships. Only an owner changes an existing administrator's API role, through `POST /api/app/operators/:id/api-role` with `role` set to `admin` or `member`. The protected setup owner cannot be demoted through this door.

Send a token only in the `Authorization: Bearer` header to the versioned API. Named actions are independent. Reading bookings does not permit changing them. API authority does not create an operator session or grant access to operator documents, archives, erasure or role management. Requests outside the credential's host or team scope return no foreign record.

## Host partitions

A native active person can be registered as an API host using `POST /api/app/api-hosts` with their `operatorId`. List the directory with `GET /api/app/api-hosts`. Assign an existing event type with `POST /api/app/api-hosts/:id/events`, supplying `eventTypeId` and explicitly acknowledging `transferBookings: true`. This assignment transfers access to the event's existing bookings as well as future bookings. Only an owner or API administrator can make this change. The original host remains the default for unassigned event types.

The directory partitions API access to native bookings. Public profiles and connected calendars still use the installation's shared configuration. It does not establish separate public host profiles or separately connected calendars. Removing a person detaches their native identity and closes their host partition without transferring those bookings to another host.

## Link a booking to a sales opportunity

An owner or API administrator verifies the upstream installation ID with the integration owner. In **Settings → API credentials and connected apps**, choose **Machine application**, the intended host and expiry, and **Link bookings to sales opportunities**. Pin that installation ID. Use a separate, stable namespace for each installation. Keep the client ID and installation mapping for seller verification. The equivalent private registration is `POST /api/app/oauth-applications` with `grantType` set to `client_credentials`, `scopes` set to `["opportunities:link"]`, `opportunityInstallationId`, `name`, `expiresAt` and the intended `hostId` or `teamId`. Omit both only for workspace access.

The integration exchanges its client credentials server-side at `POST /api/oauth/token` using form fields `grant_type=client_credentials`, `client_id`, `client_secret` and `scope=opportunities:link`. That permission alone cannot read bookings or mark attendance. Use the exact native booking ID from a verified [booking-created webhook](WEBHOOKS.md) (`data.bookingId`) or an authenticated booking creation response (`id`). Confirm the pairing in the upstream system. Never match on visitor text, campaign, email or time. Keep both opaque IDs out of booking URLs, redirects and visitor inputs.

Send the bearer in the authorization header and a fresh random `Idempotency-Key` (16–128 characters) to `POST /api/v1/booking-opportunities`. The JSON body below uses synthetic values. Installation and opportunity IDs each accept 1–128 ASCII letters, digits, underscores or hyphens. Never use contact details or credentials.

```json
{
  "bookingReference": "01MA8Q6SXA88K1F135PJZB9M95",
  "installationId": "west_01",
  "opportunityId": "opp_41",
  "supersedes": null
}
```

Save the returned receipt `id`, `revision` and `recordedAt`. Retry the identical request with the same key. A replay acknowledges the original revision even if corrected later. A new key without the current receipt cannot replace a link. To correct it, use a fresh key, the same booking and installation, the new opportunity ID and the latest receipt ID as `supersedes`. To withdraw, set `opportunityId` to null. A new association after withdrawal must cite the withdrawal receipt. Resolve a 409 against `opportunityHistory` in the owner's private `GET /api/app/bookings/{id}` response. Revocation stops new writes and preserves history. Archives carry historical associations with application access revoked. Booking erasure removes every revision.

Only native bookings with an event type in scope are eligible. One current association follows the booking through reschedules. A receipt records a machine assertion at Dial's server time. Independently verify the expected application and installation, current upstream facts, host attendance, payment and consent before acting. Visitor attribution and operator annotations provide separate evidence. This write sends no notices and changes no campaign count.

A signed Business agent can record the same link with `dial.bookings.link_opportunity` and separate `dial:link` consent, without a machine application. It follows the same rules, and `method` reads `signed_agent`. See [carrying bookings to another system](../src/agent-door/README.md#carry-bookings-to-a-crm-or-other-system).

### Read the current outcomes for one opportunity

Choose **Machine application** and **Read linked outcomes for one host**.
Register a single host and upstream installation, with `scopes` set to
`["opportunities:read"]`. Exchange using that scope. A link writer needs
separate permission to read. Personal credentials, team or workspace grants
and delegated OAuth clients cannot obtain this scope.

Use `POST /api/v1/booking-outcomes` with the bearer in the authorization header
and the exact case-sensitive pair in the JSON body. This is a read. Using the
body keeps the identifiers out of URLs.

```json
{"installationId":"west_01","opportunityId":"opp_42","limit":50,"offset":0}
```

Page `bookings` by offset against `totalCount` (up to 100 per page). Each item
has the booking ID, current state, occurrence ID and times, attendance status
and mark time when known, and current machine association. Check the writer
application and evidence separately. Corrections, withdrawals and host transfers
affect the next read. A cancellation keeps its link. No visitor contact details
or management URLs are included. Signed Business agents use
`dial.bookings.outcomes` with separate `dial:outcomes` consent.

### Reproduce locally

With the pinned toolchain installed, run `corepack pnpm@10.12.4 run build` and `node --test tests/agent-door/booking-opportunity.test.mjs`. The disposable Worker uses synthetic applications, held queues and an isolated provider edge. The test books through public selection and confirmation, moves one booking, then dates its current occurrence in the past to exercise both host marks. It pages [the exact pair](../src/agent-door/README.md) across dates after a host transfer, cancellation, writer revocation and restart. It prints the fresh downstream booking reference, occurrence, receipt, attendance change and exact drill-through arguments. Use those dates with [the report calls](../src/agent-door/README.md). The illustrative ID above expires with its lab. No external system is contacted to verify a deal.

## Delegated OAuth connection

Register a delegated application with a precise HTTPS callback, expiry, scopes and optional host or team. Registration grants no booking access. A machine application instead uses its explicitly registered client-credentials grant and cannot use delegated authorization codes.

For a delegated connection, send the person to the installation's Settings page with these query parameters:

- `client_id`: the registered application's ID.
- `redirect_uri`: the exact registered HTTPS callback.
- `response_type`: `code`.
- `scope`: a space-separated subset of the registered actions.
- `state`: an unpredictable value of at least 16 characters, retained by the client for comparison.
- `code_challenge`: the unpadded base64url SHA-256 digest of a fresh PKCE verifier.
- `code_challenge_method`: `S256`.

An active owner reviews the app, actions, host or team, expiry and callback in Settings. The conservative consent policy currently permits owners only. Administrators register applications and issue personal tokens; they cannot approve delegated access. Declining grants nothing. Approval records an audit fact and offers an explicit return to the registered application. The callback carries the original state and a single-use code, valid for at most five minutes. The client must verify the state before exchanging the code.

Exchange at `POST /api/oauth/token` using form-encoded `grant_type=authorization_code`, `client_id`, `client_secret`, `redirect_uri`, `code` and `code_verifier`. The verifier must be 43 to 128 unreserved characters. A mismatched callback, incorrect client secret, wrong verifier, expired code or replay yields no access token. Successful access expires within one hour and never later than the application or consent expiry. No refresh-token authority is issued.

Disconnect an approved app in Settings, or revoke its grant through `POST /api/app/oauth/grants/:id/revoke`. Only the consenting person can revoke their grant through that door; an administrator can revoke the registered application. Either revocation stops the next API request. Demoting or removing the issuing administrator, removing the consenting person, and application expiry also close the grant. Restoring a previous role or status never revives its old tokens, applications or consent. API administrators are not automatically enrolled in private booking notifications.

Secrets and authorization codes are never returned by later lists or written into application audit facts. Archives retain credential and consent metadata in a revoked state, omit secret hashes and exclude authorization codes. Restoring an archive cannot reconnect an app or revive an old code.

## Offer three times from Chrome or Edge

1. In Dial Settings, expand **Install the Dial extension for Chrome or Edge** and download the ZIP. Extract it. On the browser’s Extensions page, enable Developer mode, choose **Load unpacked**, and select the folder with `manifest.json`. A source checkout also includes this folder at `browser-extension/`.
2. Open **Dial · Offer times** from the toolbar. Under **Connect this browser for the first time**, find its registered HTTPS callback. In Dial Settings, choose **Dial browser extension**, name the connection, select one host, enter its expiry and paste that callback. Choose **Create API access**.
3. Enter your workspace URL and the issued client ID in the extension. Choose **Sign in to Dial**, review the host’s offered-times grant in Dial, approve it and choose **Return to application**. The extension uses the existing owner consent policy and PKCE. Its client ID is public. Its bearer credential lives in browser session storage and expires within an hour.
4. Choose a published event and three live times. **Hold and copy three times** reserves them for up to 48 hours. Paste into a message. Rich-text editors receive three labeled links and plain-text editors receive the labels and URLs. Each link opens the chosen time in the recipient’s booking flow. Confirmation consumes the shared offer and immediately frees its alternatives.
5. To withdraw an outstanding offer, revoke its booking link in Dial. To end the extension’s authority to create offers, choose **Disconnect app** in Settings. The next request requires sign-in again.

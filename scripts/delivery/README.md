# Managed delivery source

`rer-setup.json` is the canonical setup form shared with the local installer.
`rer-project.json` records its exact byte digest. `scripts/delivery/base/packaging.json`
selects that file and declares Dial's source identity, actual build outputs, native
bindings, public setting names, secret names, provider effects and recovery policy.
The producer is the exported Base delivery runtime. It contains no product detection.

## Who can issue a scheduling-read grant?

**Installer access is off by default.** [Dial's Worker](../../src/agent-door/index.server.ts)
declares the `scheduling-read` job. Without a verification ring,
`POST /api/rer/agent-grants` returns an empty 404 and creates no grant, even
after the owner signs in. Leave it off unless the owner has explicitly
authorized [the full scope of these reads](../../src/agent-door/README.md#scheduling-read-access).

- **Direct deployment.** [deploy.json](../../deploy.json) declares
  `RER_AGENT_INSTALLER_KEYS` as an optional runtime secret. The deployer must
  explicitly supply a JSON map of key IDs (`kid`) to public P-256 JWKs to enable
  issuance. The matching private signing key stays with the authorized installer.
- **Managed import.** This package supplies no installer ring. Managed import
  can add missing spec secrets to the form, even optional ones. Keep the
  binding out of `rer-setup.json`, owner answers, `secretNames`,
  `optionalSecretNames` and public build variables. Setup rejects it as an
  undeclared input. No Managed broker provisioning has been demonstrated.
- **Owner admission.** Without signed owner-claim bindings, an import can
  bootstrap the first owner through `POST /auth/bootstrap` with the hidden
  generated `SETUP_TOKEN`. With owner-claim trust configured, bootstrap is
  closed and the manifest's signed path is `POST /auth/owner-claim`. Neither
  path issues an agent grant. A paired Business can separately authorize
  `dial:read` at `/mcp` without an installer ring.

The [Business-managed deployment contract](../../modules/agent-door/ADOPTING.md#installer-issued-agent-grants)
requires a top-level `"installerJob": "scheduling-read"` in `deploy.json`.
Dial omits it. The pinned deployer reserves the binding in that mode and
rejects combining the job with the current secret (`installer-key-binding-reserved`).
For an already claimed, paired installation, that contract requires a deployer
to verify the active installation and the manager's approved account grant,
retain `installerKey.{business,job,kid,keyFile}` in private
`.rer/deploy/<environment>.json` and confirm the same public ring on the
serving Worker and in `receipt.config.vars.RER_AGENT_INSTALLER_KEYS`.
Packaging and owner bootstrap provide no such evidence.

## Verify the package locally

Run `node scripts/projects/integrations.mjs check` to validate the committed source
selection and generated descriptor/workflow without credentials or network access.
This is a structural source check, not hosted integration acceptance. Run
`node scripts/operations.mjs check` after setting the local inputs documented in
OPERATIONS.md. It checks local configuration, never account permissions or delivery.
Both checks must pass before an authorized live setup supplies provider credentials.

After `pnpm run build`, `pnpm run delivery:artifact` emits the schema-2 package in
`delivery-artifact/`, with raw Worker/assets payloads and exact migration SQL.
The output directory must be fresh. `pnpm run verify:delivery` packages to its own
fresh temporary directory and compares every payload with the actual build output.
The declared dead-letter queue has its own JOBS_DEAD producer binding so it is an
explicit installation resource. The native BookingCoordinator, queue consumer,
minute schedule, D1 and R2 declarations come from emitted Wrangler configuration.
No credential values are inputs to packaging. Provider effects declare possible
calendar, conferencing, OAuth and mail activity; they do not grant consent.

`management/integration/deployment-spec.json` publishes that same spec for RER's
Managed Configure form, so an imported repository needs no pasted specification.
After changing build bindings, migrations or packaging policy, run `pnpm build`
then `pnpm deployment-spec:generate` and commit the result. Verify runs
`pnpm deployment-spec:check` against the built Worker and refuses drift.

After building and packaging, run
`node --test tests/imported-setup.test.mjs tests/delivery/imported-setup.test.mjs`.
These checks compare the setup secrets with both specs and reject unknown
inputs, reserved setup names and a public Connect client ID. They exercise the
packaged Worker with synthetic Stripe settings present and absent. The test
itself injects a synthetic ring in the cases labelled `broker present`.
With that ring, a valid signed request before bootstrap returns 503
`sponsor_unavailable`. After bootstrap a wrong signer gets 401 and a valid
request gets 201 with exactly `["dial:read"]` for the native setup owner.
With no ring the same route stays at 404 before and after bootstrap.

## Delivery and owner handoff

The CLI adapter uses rer's `ownerDeploy` directly, preserving its
`managesHostedOwner` marker and native owner/token retirement workflow.

`.github/workflows/rer-managed.yml` calls the trusted delivery workflow at an
immutable commit. Full verification includes the local owner-claim HTTP tests,
built-artifact checks and the native editor browser journey at 1440 and 390 pixels.
The browser fixture replaces only the management network edge and sends no external
traffic. Hosted management, preview or production provisioning, owner handoff and
live provider acceptance require a separate authorized installation.

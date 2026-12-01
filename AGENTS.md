# AGENTS.md — building a seed

## Run it locally

From an existing checkout, follow [the README's checkout quickstart](README.md#from-an-existing-checkout).
It includes the pinned CLI and a fallback for restricted networks. For a
chosen local owner address, use:

```sh
rer install
rer setup --owner-email you@example.com
rer dev
```

Use the real owner mailbox on a real installation. On an isolated local
checkout, a reserved example address works because dev uses one-click sign-in.
Setup can prompt for the address. `dev` prints `RER_SIGNED_IN EMAIL` and `RER_OPEN URL`:
open that URL on this computer and Dial opens signed in as the owner; a fresh
owner lands on authenticated `/setup`, see `OPERATIONS.md` for completion.
`RER_OPEN` carries the checkout's local dev key in its fragment (it is only a
cookie after the page trades it); treat the line as a credential. Local dev uses one-click sign-in and silently suppresses mail. The product name
reads Dial Dev; demos read Dial Demo. Dev persona endpoints remain key-gated;
there is no injected identity bar or captured-mail inbox.
Stop dev with `rer dev --stop` or Ctrl-C before a build.

For an owner adaptation, start with [Adapting Dial](docs/customizing.md) and
the [Saltmarsh example](examples/saltmarsh-outdoor/README.md).

```sh
rer build
rer export --output exports/dial.rer
rer reset --yes
rer import --input exports/dial.rer --yes
rer setup --owner-email you@example.com
rer deploy --dry-run
rer describe
```

Before a deploy, run the tests of the files you touched and `rer build`; add
`rer deploy --dry-run` to validate the real target. `rer verify` is the whole
suite and runs in CI, so do not run it locally before a deploy.

Export anything needed before reset and save the original private settings
securely outside the local state paths. Restore those settings, including the
same `SESSION_SECRET`, before import; import requires an empty destination and
explicit confirmation. A real deployment is a separate owner-account
operation using `rer deploy --environment production`. These
examples do not claim that a deployment or release occurred. See
`OPERATIONS.md` and `SEED-COMMAND-CONTRACT.md` for the full effects and flags.

For owner-copy updates, see [Updating](docs/updating.md). Rehearse with a
same-revision restore in a separate worktree and verify owner behavior after
applying the release. [Team access](docs/team-access.md) covers API administrators.

This repo develops a **seed**: a complete, refined, self-hostable product that buyers install, customise with their own agents, and receive updates for. The requirements below describe the release target; check `HANDOVER.md`, `seed.json`, and `package.json` for current implementation and available commands.

Read `CONTRACT.md` first. `AGENTS.consumer.md` supplies owner guidance where the actual distribution uses it; this file governs author work.

## Rules

- Calibrate against current demonstrated agent capability and observed runs. Expect capable agents to implement and maintain complex systems; code size and customisation do not by themselves imply a human maintenance burden, and a merge conflict is work for the owner's agent, not evidence of one. The agent chooses how upstream changes come in; the outcome is what is verified. Diagnose instructions, context, model choice, and tooling before declaring a capability limit. Optimise accepted-change cost while preserving owner intent, and revise expectations as the frontier advances.
- No mock code or fallbacks in production paths. Fail loudly naming what is missing. Mocks live in tests.
- Remove dead code. No flags to hide it. A shim that carries a released extension contract across a version is the one exception, and it names the version that removes it.
- Small, decoupled files. Split before adding.
- Parallelise independent work. Migrations and ordered writes are not independent.
- A wrong LLM output is an instruction, schema, or normalisation bug. Fix that; never add a semantic fallback. Retry only transient transport failures, with bounds.
- Before a deploy run only the tests your change touches (their test files) and `rer build`, then exercise the affected journeys on the real local runtime or an authorized preview; `rer verify` (the whole suite, most of an hour) is CI's and the release's, never a step before a deploy. Record uncovered checks and distinguish local evidence from deployment.
- Locally, each browser journey in `tests/managed-mail.test.mjs` skips if its Chromium executable is missing. Run `pnpm exec playwright install chromium` to use the same browser as CI.
- Reuse maintained implementations where they save work; introduce or replace boundaries for concrete product needs.

## Ownership and integration

This checkout owns its tracked product inputs. Core, extension and migration
folders are conventions, not separate ownership or update boundaries. Owners and
their agents may change any source, core logic, schema, UI or infrastructure.
Choose any integration method, including merge, reapplication or rewrite, and
verify the resulting product against recorded owner requirements. Preserve all
customisations and applied migration history; never regenerate over owner work.
Deep divergence can still adopt or adapt later shared improvements.

## Maintained stack

The following stack is the maintained starting path, adaptable by an owner or fork. Preserve applicable requirements when changing it. Dated first-party migration instructions below remain binding for that parked work and do not impose a universal fork architecture.

One TypeScript Cloudflare Worker serves the API, operator app, and public surfaces; a second needs a concrete isolation, security, or scaling reason. Hono + Hono RPC own declared contract HTTP routes, while the custom Worker entry retains Queue, Cron, email, and other event/named exports. React + TanStack Start owns selected React document SSR/prerender and server-function dispatch; TanStack Router remains its underlying dependency. shadcn/ui + Tailwind. Drizzle on D1.

## Rendering architecture

TanStack Start serves the current React documents. Preserve the routing and authentication boundaries documented in [RENDERING.md](RENDERING.md).

Keep the product contract, native authentication and sessions, declared Hono HTTP surfaces, Worker event handlers, D1/R2 data and migrations, and genuine public 404 behaviour intact. Public React documents need SSR HTML or an explicitly allowed invariant prerender; preserve any authoritative Hono/R2 public response in its contract owner, require the native session inside every private server function, and retain client-side app navigation after hydration. The recipe is accepted through local workerd validation only; it makes no remote-deployment claim.

The current URL convention is: `/` is the deployment's public landing — the owner's front door, or the product's own public surface where it has one — the operator app lives under `/app` behind a session, and sign-in is at `/signin`. Every sessionless path is declared in `seed.json → deploy.publicPaths`.

D1 for data, R2 for files, Queues for jobs, Cron for schedules, Workflows for multi-step retriable orchestration, Durable Objects for suitable coordination or realtime needs, KV as cache. Preserve authoritative-data and durability requirements when adapting these choices. Handlers are stateless; in-memory state is cache only. Web-standard APIs over Node.

## Source layout

Inspect the actual source and scripts before changing the product. `src/core/`,
`src/ext/`, platform adapters, feature APIs and separate migration directories are
useful existing conventions, not protected ownership boundaries. Keep cohesive
responsibilities and small files. Owners may change imports, APIs, core schema,
framework and infrastructure; update affected integration and verification together.
Keep server dependencies and secrets out of browser bundles.

Shared source can be substantial, optional and maintained in an edition, family,
Base or independent repository. A complete tested combination should save
implementation and adaptation effort. Share useful edition mechanisms and tests,
then verify real adoption and meaningful variation in other products.

## Contract and manifest

`BASELINE.md` records shared security, privacy and operational requirements;
`CONTRACT.md` records product behavior; `seed.json` describes the product using
its actual schema. Read recorded owner intent wherever this repository keeps it.
All these files are editable. Deliberate changes identify affected clause IDs,
explain the replacement requirement and security consequences, and retain tests
for the owner's intended result. Do not weaken a guarantee silently. Shared
requirements may be maintained with the implementation that owns them; identical
wording alone does not require promotion into Base.

Keep stable clause IDs, never reuse published IDs, and reserve `BASE-` for baseline
clauses. Add tagged tests for observable requirements, including replacements or
supersessions. Use the contract helpers and reporting this edition implements;
a shared pack, override registry or automatic supersession report is not assumed.
Distinguish satisfied, intentionally changed, broken and uncovered requirements;
an untested clause is not evidence. Record meaning changes by ID in release
metadata using its actual schema.

Declare capabilities, non-goals, externals, environment, health/public paths,
supported extension points, accessibility and operating costs truthfully. Keep
capacity and rate limits in the implemented manifest fields and feature latency
in its clause; distinguish tested measurements from targets or estimates. Do not
claim catalog, CLI or harness behavior that the current implementation lacks.

## Data and logic

- The current repository/service/route split keeps persistence and policy inspectable. Adapt that structure coherently when useful; validate inputs at trust boundaries and keep authorization server-side.
- Events are facts. Jobs are commands.
- Operations are semantic (`archiveConversation`, `requestAiDraft`). Runtime validation at every trust boundary.
- Every entity has `id` (ULID), `createdAt`, `updatedAt`. Custom fields are enabled per entity in `seed.json`. Sidecar tables and new core columns are both available; choose the model that serves the product and verify migration of existing data.
- Preserve already-applied migration history. Destructive changes are expand → migrate → contract with a recovery step.
- Queue consumers and webhook handlers are idempotent. Failed jobs are never swallowed.

## Platform, extension and configuration

Platform adapters are a useful way to isolate bindings and external services.
Choose owned primitives or hosted dependencies for the actual requirements and
operating cost; declare new externals and preserve privacy, access and secret
boundaries. Native sessions are the maintained default. No telemetry, phone-home
or kill switch.

Contributions, policies, events, UI slots and adapters can simplify recurring
changes, but have no quotas or mandatory framework. Their presence does not limit
core edits. Version supported public extension contracts and document breaking
changes; owners may change internal APIs and integration together. Runtime plugin
machinery is an implementation choice requiring a real use and appropriate trust
boundaries, not a universal requirement or prohibition. State lint guarantees only
when the actual lint configuration enforces them.

Keep secrets out of tracked source and client bundles. Owner configuration and
infrastructure source may live wherever useful; preserve real installation values
when updating. Required configuration must fail visibly naming what is missing.
Provision resources idempotently by deterministic identity where supported; verify
find-or-create behavior and preservation of existing resources before claiming it.

## Commands and verification

Lander-Regenerate: node scripts/contract-docs.mjs write

Then run `node scripts/contract-docs.mjs check`. Supply `--clauses` followed by the
IDs of the clauses changed by the landing. The legacy document layout stays
until ct rewrites it. Regenerate the edition source lock last with
`node scripts/edition-authoring/cli.mjs lock`, then run its `check` command.

Use README.md, OPERATIONS.md and `SEED-COMMAND-CONTRACT.md` for the current RER
command path and actual package aliases. Do not infer provisioning from a
command name, deployment from a push, previews from a PR, or account-free
provider behavior. Run only implemented commands within session authority and
record missing release capabilities in HANDOVER.md.

Verify affected contract and baseline requirements, types/build, migration from
existing data, and real application journeys using the available checks. Test
portable export and restoration before claiming them. A clean clone and Base
checks alone do not establish the whole product contract. Record test gaps,
failed attempts and local versus deployed evidence explicitly.

## Releasing

Keep contract changes and tagged tests aligned with behavior. Preserve applied
migration history and verify forward migration and recovery for schema changes.
Use the actual RELEASE.json schema to record clause changes, extension changes,
migrations, breaking changes and instructions for updating agents.

Verify the complete candidate, including intentional source, schema, UI and
infrastructure divergence, against recorded owner intent. Retain fresh screenshots
with external verification evidence when appropriate. Describe clean-clone startup and the actual
distribution process accurately; do not assume a release harness, verified-tag
filter, consumer-guide replacement or publish command exists. If the distribution
ships AGENTS.consumer.md as AGENTS.md, check the emitted guide against actual
paths, commands and readiness. Preserve the author repository and owner forks.
Commit, tag, publish and deploy only within session authority.

## Contract regeneration

Keep the retained contract format until ct's judged conversion. Regenerate the
acceptance table, claims and summary from CONTRACT.md before the source lock.

Lander-Regenerate: node scripts/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock

Check with `node scripts/contract-docs.mjs check`, then
`node scripts/edition-authoring/cli.mjs check`.

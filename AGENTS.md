# Dial: agent instructions

Dial is a Run Edit Run seed at just-every/run-dial with the run site run-dial.com.
Run commands from the seed root. Use the exact `@runeditrun/rer` version in
`package.json` for package-mode seeds. For example, run
`npx -y --cache .rer-home/npm @runeditrun/rer@PIN dev` with the recorded pin.

## Launch for review

Run `rer dev` for a local look. It sets up a fresh checkout on its own.
Share the ready address and keep `RER_OPEN`, a sign-in credential, private to
the owner. Stop with `rer dev --stop` before building or verifying.

## Set up for a company

Run `rer install`, then `rer setup --answers PATH --non-interactive` with
a private mode-0600 JSON file keyed by `rer-setup.json`. Use the company's
approved details and owner mailbox. Keep answers, credentials and sign-in
links out of Git and logs. Use `rer dev` to check setup and sign-in locally.
Follow [bring-it-up](https://github.com/runeditrun/agent-harness/blob/main/skills/bring-it-up/SKILL.md)
for handover and owner approvals.

## Change, deploy and prove

Read `CONTRACT.md` and the seed notes below. Change the UI, rules, schema or
infrastructure to meet the company’s requirements. Run typecheck, the affected
journeys and `rer build`. Use the owner-approved account and settings for
`rer deploy`. After an authorized deployment, run `rer smoke` against that
environment and check the declared job and its cleanup. Use synthetic records
and local mail sinks during development. The owner handles provider sign-in
and payments.

## Take an update

Follow [take-update](https://github.com/runeditrun/agent-harness/blob/main/skills/take-update/SKILL.md)
to merge the release tag and rehearse schema changes on restored data.
For a rer pin move, run `node /path/to/base/foundation/pin-move.mjs --to VERSION`
from the seed root. Review the reported migrations and run the door tests.
Regenerate the edition source lock after the last source or documentation change.

## Agent door and data

Keep the shared [agent door](https://github.com/runeditrun/base/blob/main/modules/agent-door/ADOPTING.md)
and its declared conformance journey current with the rer pin. Enforce live
authority, scoped grants and consent at the server. Require native human
approval when the door declares it. Preserve audit and erasure guarantees.

Keep applied migrations byte-for-byte and put schema changes in new numbered
files. Back up before destructive work and rehearse restore in an empty
destination. Use the product’s signed-in move-in flow to review and reconcile
incoming records. Keep exports private and follow
[backup-and-restore](https://github.com/runeditrun/agent-harness/blob/main/skills/backup-and-restore/SKILL.md).
List new Markdown in `docs/site.json` as a page or GitHub-only file.

<!-- The sections above are Base's, regenerated from Base's foundation/template/AGENTS.md. Everything below is this seed's own and is kept as it is. -->

## Work on Dial

Use Node 22.20.0 and pnpm 10.12.4. Read `BASELINE.md` and `CONTRACT.md`
before editing. Preserve published clause and extension IDs and record
behavior changes by ID in `RELEASE.json`.

To take an update, start with [Updating](docs/updating.md#coming-from-an-older-version)
of the version you are going to. It says per version what to settle and to ask
the owner first, and how to go back. When a release needs such a step, add its
row there. Before you update a deployed Dial, back up its database, with an
owner’s sign-in or [without one](docs/backups.md#save-the-hosted-database-without-a-sign-in).

For first-run content, add a `company` object to the private answers file.
Use the company name, time zone, introduction, hosts, bookable services
with their lengths, and weekly hours declared in `src/first-run.json`.
The name is optional for existing installations. Put only approved public
copy in the company content. Verify the owner’s `/setup` and the public
booking page they link to. Preserve the owner’s existing profile, hours,
events and bookings. Mail and calendar connection are separate owner steps.

Use native sessions and check operator authority in private handlers.
Keep booking and invitation capabilities bound to their own records and
actions. Use `agent-surface.json` for Dial’s tool scopes and action classes.
The live `/docs/agents` reference comes from the action registry. Keep
provider credentials server-side and exercise mail, calendar and payments
at the synthetic provider edge. Follow `ERASURE.md` for archive and erasure
scope.

Lander-Regenerate: node scripts/contract-docs.mjs write

# Adopt the agent door

The edition owns its tools, native adapters, migrations and release evidence. The
module provides the shared transport, credentials, policy and review machinery.
Keep the edition's existing interface and authorization decisions authoritative.

A review-disposition call that completes must retain its linked review; a native refusal must audit `refused` with the returned code, open no review, and preserve any bracketing native witness.

## Approval and review queues

Refresh `queue.ts`, `approvals.ts`, `reviews.ts`, `pages.ts` and `page-words.ts` together in a
vendored door. Paging itself needs no migration or adapter change. Apply the
[review version migration](#guard-a-native-write-with-a-review) for the current runtime. Preserve query strings
on `/agents` and pass through the list APIs' `Link` headers. Conformance already
follows review links. Custom clients should [follow both lists](README.md#finding-older-work)
through empty pages. A cursor grants no authority.

To check a copy, put 400 newer items for other people ahead of a named person's
work. Follow both Older links twice and confirm the original actions still use
that person's session and the exact approval evidence. To undo, restore the
previous runtime files together and drop the new dashboard query parameters.
This restores the prior discovery limits without changing stored work or
reversing any completed decision.

## Guard a native write with a review

### Upgrade and file set

Refresh the whole door at one public commit containing the migration registry
entry. For the 0051 change alone, the runtime files in
`modules/agent-door/` are

- `index.ts`, `reviews.ts` and `events.ts` for versioned reviews
- `credentials.ts`, `transport.ts`, `execution.ts` and the new `native-write.ts`
  for bearer checks, also exported by `index.ts`
- `page-words.ts` and `pages.ts` for owner display.

Take the first two groups together even if only one check is used. Keep
`schema/agent-door.sql` current for fresh databases. Retain the sibling
`modules/agent-access-revocation` and its route. The CLI mirror alone does
not upgrade a seed's door.

For a recorded copy use a Base checkout containing both pins. Substitute the
full target commit and exact copy path in `base-copies.json`. An older
revision may cross other migrations too. Inspect each reported edit.

```sh
rer refresh-base --offline --base "$BASE_CHECKOUT" --ref "$BASE_COMMIT" \
  --copy src/modules/agent-door --edition-migration agent-door-review-version \
  --edition-migration agent-door-saved-authority
```

Reconcile any adapted files. Refresh leaves the seed's migration and column
inventories to its owner. Check `PRAGMA table_info(agent_door_reviews)` first.
For a store missing `version`, put the following SQL from
[`0051_agent_review_version.sql`](../../default-seed/migrations/core/0051_agent_review_version.sql)
in the next numbered migration. Apply once. Never edit an applied file or run
this delta after creating the table from the new schema.

```sql
ALTER TABLE agent_door_reviews ADD COLUMN version INTEGER NOT NULL DEFAULT 0
  CHECK(typeof(version)='integer' AND version BETWEEN 0 AND 9007199254740991);
```

Append `version` to every `agent_door_reviews` column inventory, including
the erasure map as in `default-seed/src/agent-door/erasure.ts`. Keep the
existing selectors and run `checkAgentArtifacts(db, map)`. Drain old writers
and in-flight work, migrate, then switch all writers and maps together before
enabling guarded writes. Older writers do not advance versions. A new or
migrated row starts at zero, including an already reviewed row. The migration
keeps saved decisions, marks, timestamps and row positions intact. It cannot
reconstruct earlier changes. Discard snapshots across upgrades and restores.

### Capture and commit

Use the original review ID and originating decision ID linked to the native
item on the server. A retry may have a different audit ID. The guard checks
the review's own `saved.decision_id`. Never take the snapshot, SQL or marker
from the caller. Check native access before reading and retain every native
permission, policy, erasure, item identity and revision condition at commit.
The example assumes one D1 database and an item with a unique `id`.

```ts
import { reviewedSnapshot, reviewGuard } from './modules/agent-door/index.ts'

const snapshot = await reviewedSnapshot(db, item.review, item.decision)
if (!snapshot) return conflict()
const value = await readExternal()
const guard = reviewGuard(snapshot)
const write = await db.prepare(`UPDATE items SET value=?, revision=revision+1
  WHERE id=? AND review=? AND decision=? AND revision=? AND ${guard.sql}`)
  .bind(value, item.id, item.review, item.decision, item.revision, ...guard.bindings).run()
if (!write.meta.changes) return conflict()
```

The supported SQL predicate takes the original `id`, `decision_id`, `version`
and `marked_by`, in order. The marker is the native person's ID.

```sql
EXISTS(SELECT 1 FROM agent_door_reviews AS r WHERE
  r.id=? AND json_extract(r.saved,'$.decision_id')=? AND r.state='reviewed'
  AND json_type(r.saved,'$.tombstone') IS NULL AND length(trim(r.marked_by))>0
  AND r.version=? AND r.marked_by=?)
```

On a miss, discard the external result. A retry starts with a fresh snapshot
and a fresh read. A separate SELECT after the read leaves a race. For multiple
effects use one D1 batch. A zero-row update does **not** abort a batch. Gate
every dependent statement or use a constraint that aborts the batch. For one
receipt directly following the conditional update, the proof uses
`INSERT INTO receipts(revision,value) SELECT ?,? WHERE changes()=1` in the
same batch. A receipt constraint failure rolls back the update too.

### Semantics and undo

Live review lists and mark responses add `version`. Existing POST bodies,
review handles, approvals and relay projections stay the same. Each committed
`reviewed`, `flag` or completed `undo` advances the counter once, even if
the state, person and timestamp repeat. A stale comparison returns 409
`review_conflict`. A failed undo restores its claim without counting a mark.
Repeating a completed undo returns the closed review. At the safe integer
limit further marks conflict. Flag retention and its mark share a D1 batch.
Event callbacks run after commit. Native undo work runs under its separate
claim and cannot be rolled back by the door's final D1 write.

The comparison is valid at that native write in that database. It grants no
authority, consumes no review, and cannot cover an external effect or a later
flag. Publication, withdrawal and their ordering remain seed responsibilities.
Only door writers may mark reviews. Do not substitute a timestamp, relay
position, approval revision or review state for the counter.

To undo adoption, stop guarded work, drain writers and discard snapshots.
Revert the seed integration. Keep the additive column, migration history and
updated erasure inventories even if restoring the prior door runtime.
Keep guarded writes off while any old writer can run. Re-enable only after
upgrading all writers and capturing fresh snapshots. This preserves completed
marks and native effects.

Run the focused proof from Base with the pinned workspace installed. The
0.2.96 upgrade case exercises the bundled door and native write on local D1.

```sh
node --test --test-concurrency=1 --test-name-pattern='deltas plus relay' modules/agent-door/tests/schema-upgrade.test.ts
```

## Show people what they decide

The approval page puts the words a request sends or publishes first, with
their line breaks. Give them as `text` in the tool's `summary`:

```ts
summary: args => ({ target: { id: args.chat, name: args.customer }, text: args.body, items: ['Channel: website'] })
```

- Without `text`, an item with a line break or more than 160 characters is
  shown as the words. Tools that already pass the words as an item keep working.
- Name the record in `target.name`. The page and the activity list use it.
  Record ids in brackets after a label move to Details.
- To link the result, return a resource whose `uri` is `https` or on the
  app's own origin. Other schemes are not linked.
- Waiting requests with the same tool and agent are offered on one page. Each
  tick is a separate approval with its own revision and summary hash.
- One approval releases one request. Nothing stands afterwards, except a lasting
  yes to a kind of [customer send](#ask-before-the-first-customer-send).

To take this into an existing copy, refresh the whole `agent-door` module and
then add `text` in the tools that send words. There is no migration. A request
that was already waiting when its tool's summary changed answers
`approval_evidence_changed` and the agent has to ask again, so decide waiting
requests first. To undo, restore the previous files. A decline reason stays in
the saved request and older doors ignore it.

## Ask before the first customer send

A tool can declare that some of its calls write to a company's customers in a
new way. The first call of each kind then waits for the owner, also where
company policy lets it run. The owner chooses a lasting yes, or a yes to this
one only. A tool that declares nothing is never held this way.

```ts
standing: {
  words: {
    'outreach.email.first': 'Agents may send a first email to somebody who never wrote to us.',
    'outreach.email.reply': 'Agents may answer somebody who wrote to us first.',
  },
  async kind({ thread, campaign }) {
    if (await campaignApproved(campaign)) return null
    return await customerWroteFirst(thread) ? 'outreach.email.reply' : 'outreach.email.first'
  },
},
```

- `words` holds one sentence per kind. The owner reads it beside the button,
  and it says all that a lasting yes allows. Name a kind once in the app. A
  lasting yes stands for the name, so give a kind a new name when what it
  allows grows. Rewording a sentence also closes the requests that wait on it
  (`approval_evidence_changed`).
- `kind` names the kind of this call from the tool's own records. Never take the
  answer from an argument the agent sets. Give an answer to somebody who wrote
  first its own kind, or return `null` to let policy alone decide it. Return
  `null` for a step in something the owner already approved, and for a call that
  sends nothing. A name missing from `words` fails the call.
- Classify the send as `external`. Only silence keeps the first ask: the door
  asks where the call would run and no rule names `external` and lets it. A `*`
  rule names no customer sends, whatever limit, counterparty or direction it
  carries, and also when it says `review`. A rule that names `external` and says
  `autonomous` or `review` is the owner's yes already, for every kind: nothing is
  held and no lasting yes is written. Such a rule for one seed, specialist or
  agent answers for that one alone. Without the rule the door asks again, unless
  a lasting yes stands. Look at the `external` rules already in place: the policy
  form and per-class Business settings write them.
- Policy still decides first: an approval rule, block or company policy hold
  keeps deciding, and the door does not add its own question. Under a `*` rule
  that says `review`, calls on a lasting yes are still reviewed afterwards.
- A lasting yes begins with the send it was given for. Where the door or the tool
  then refuses that send, the lasting yes ends with it.
- Add `once: true` when a yes to these kinds must never last.
- Put `ctx.standing` in the write that sends, when it is set:
  `... WHERE ${ctx.standing.sql}` with `ctx.standing.values`. A take-back that
  lands first then stops that write. The door checks once itself, as the call starts.

The owner sees what stands on `/agents` and takes it back there. The row counts
for one Business and installation, while the person who gave it is the owner.
Under a new owner it no longer counts and the next one asks them.
Agents read `_meta["com.runeditrun/standing"]` in `tools/list` before they call:
`needed`, `standing`, `not_needed` (policy names it), `each_time` or `policy` per
kind. Afterwards the receipt's `yes` is `once` or `standing`.

To take this into an existing copy, refresh the whole `agent-door` module and
apply [`schema/standing-approvals.sql`](schema/standing-approvals.sql) (reference
migration `0053_agent_standing_approvals.sql`) in a new numbered migration
**before** the new files run. It only adds one table, one index and one trigger,
and can run again. A copy that already has this table keeps its rows. Add
`agent_door_standing_approvals` to the erasure map as in
`default-seed/src/agent-door/erasure.ts`. Where the map retires operator
references, erasing the owner deletes the rows they gave.
Archives carry the rows, so restoring an older one brings back the yeses it
held. Look at `/agents` after a restore. Then declare `standing`.

Without the table, a tool that declares `standing` sends nothing: those sends
fail, and so do `tools/list` and `/agents`.

A request that already waits when the app is updated is approved as before,
unless the update changes what its summary says, for example by moving the words
from `items` to `text`. That one answers `approval_evidence_changed` and the
agent asks again.

Conformance (`rer verify`) answers the first ask once, as the person, and checks
that nothing changed before the yes. Its other phases then state a rule that
names `external`. An earlier rer fails a tool that declares kinds at its first
send, so pin rer 0.2.277 or later with the declaration.

To undo, remove `standing` from the tools: policy alone decides again and saved
rows have no effect. Keep the new migration and the erasure map entry. If you
restore the older door files instead, on the same store: a first send that waits
answers `approval_evidence_changed`; new sends run as policy says, with no first
ask; lasting yes rows stay, unseen, and count again after the next update; and
the audit counts the calls that were held as differing from policy.

## Show waiting requests in the Business

A copy paired with a Business can put a request that waits for the owner on
their Today, and list the lasting yeses they gave. The door does it for every
tool: a tool adds no code. The owner still answers and takes back here.

1. The held answer carries `business_request`, also under
   `_meta["com.runeditrun/business-request"]`: `tool` names the Business tool and
   `arguments` are ids, digests and classes, never the words. The agent passes
   them on unchanged. The same call with the same key returns them again. The
   field is absent when somebody other than the owner has to answer, or when no
   Business asked. It is not only for customer sends: every held call that only
   the owner can answer has it, also in a tool that declares no kinds. A Business
   that does not know these arguments refuses them; the request waits here as
   before and nothing is lost.
2. The Business reads the request with a signed pull,
   `POST /api/rer/native-approval-read`. With the header `Rer-Business-Today: v1`
   the answer also has `classes`, and while it waits `ask`: `title`, `subject`,
   `to`, `text`, `lines`, `more` and `allows`, taken from the tool's `title`,
   `summary` and `standing.words`. Put what goes out in the summary's `text`, and
   whom it goes to in `recipients`: this is what the owner reads. Long words are
   cut and marked `more`. Name each kind `<seed>.<name>` with letters, digits,
   `-`, `_` and dots only, or the Business cannot list this copy's lasting yeses.
3. `state` is `pending` until it is decided, then how it ended. `standing` says
   whether a lasting yes is on offer under the policy in force. `ended` means a yes
   can no longer carry it out. In the first minute after a yes, while the call is
   still being carried out, the read answers 404: a yes that could not start
   the call is given back and the request waits again. `standing` is true only
   where the send would accept a lasting yes: with a daily limit used up, or a
   company rule holding the act, the yes is for this one only. The approval page
   here can still show the lasting choice then; pressing it says the effect
   changed, and the request keeps waiting.
4. `POST /api/rer/standing-approvals-read` lists the lasting yeses in force, with
   `words` and `classes` under the same header. It lists none where a policy rule
   names `external` and lets it go, because that rule is the owner's yes. It
   answers 404 when no tool declares a kind.

Both reads are for this Business, installation and owner only, last a minute and
change nothing. While the Business or this copy is stopped, waiting requests are
unavailable. A request your erasure map removed can no longer be read, so it may
stay on Today until its deadline.

To take this into an existing copy, refresh the whole `agent-door` module and
route on `isAgentDoorPath(path)` from its index in place of a list of paths, as
in `default-seed/src/server.ts`. A copy that keeps its own list must add the two
paths above, or the Business cannot read them. There is no migration. Requests
that were already waiting have no `business_request` and are answered on
`/agents`. To undo, restore the previous files: waiting requests keep their
deadline and are answered on `/agents`.

## Read approval and activity outcomes

“Approved. The action ran” means the decision passed and the call
returned a result. That result can still report unknown delivery. A failed
call can also leave a change at the destination, for example when a write
succeeds but the reply fails validation. Neither status establishes delivery
or gives permission to retry.

Match the original operation to independent evidence from the native system,
such as a receipt or a read by the original request key. If the evidence is
inconclusive, leave the outcome unresolved. Keep the original approval text
and saved result intact even after reconciliation.

“Repeated request” records another call. It can still be waiting for
approval. The audit alone cannot tell you whether a result was sent or
received. A refusal describes that call only. Even the original key and
arguments can be refused under current policy, for example when earlier
usage counts against a daily limit. The refusal leaves any earlier effect
intact. Use existing access to verify it. Do not repeat the action, change
keys or raise limits to recover a missing reply. Reserve a unique key for
each genuinely new, authorized action.

For a copy at #974 or #975, update `modules/agent-door/answers.ts` and
`modules/agent-door/page-words.ts`. Check any seed overrides of the affected
answers, including explicit messages and next steps. Keep `pages.ts` and existing unit
declarations. From the edition root, use a Base checkout with both commits,
the full target commit and the path recorded in `base-copies.json`.

```sh
node "$BASE_CHECKOUT/bin/rer.mjs" refresh-base --offline --base "$BASE_CHECKOUT" \
  --ref "$BASE_COMMIT" --copy src/modules/agent-door
node "$BASE_CHECKOUT/edition-authoring/cli.mjs" verify-base --offline --base "$BASE_CHECKOUT"
```

Preserve local adaptations. To undo, restore the previous files, guide and
copy record together. Old labels can overstate completion. No database
restore or replay is needed.

## Preserve exact policy limits

Refresh `policy-store.ts`, `policy-input.ts` and `page-style.ts` together
and rebuild the Worker. No migration is needed for this change. Reload
open policy editors before saving. Installing the CLI alone leaves the
Worker unchanged.

Keep the original JSON through local editing and signed delivery. The
door checks for duplicate member names after decoding escapes. Each
numeric limit must represent a nonnegative safe integer exactly. For
example, `250e-1` and `25` give the same canonical amount. A fraction
that rounds to 25 fails even when the revision digest matches 25.
The adoption receipt still identifies the entire original compact JWS.

Check the original input at every editor and signer before showing a
limit, calculating a digest or serializing the document. A receiver
cannot recover digits lost upstream or establish the units of an old
limit from a digest. Keep custom monetary units and accounting together
when adapting this check.

On a disposable store, try both `max.amount` and `max_per_day.amount`
through the local editor and signed delivery. Use a seed for daily
limits. A rejected change must leave the current policy in place.
If its source is uncertain, isolate affected reads and writes while
reconciling the original records. To undo, restore the prior Worker
and matching copy records together in isolation. Keep the store,
withdrawals, usage and receipts intact.

## Display money on reviews and approvals

For older copies, check that `pages.ts` displays both policy facts and the
saved summary and uses `approvalState` for linked activity. If it lacks
either, update both page files together and check that `approvals.ts` exports
`approvalState`. Include `ES2023.Intl` in explicit TypeScript library lists
for `Intl.StringNumericLiteral`.

The **Financial actions** policy class includes payments. The action title
and server-computed summary describe the proposed action. Use a specific title such as "Record payment
evidence" or "Pay supplier". Keep the payee and any existing explanation of
the effect in the summary. The door never infers an effect or units from those
words. A payee alone does not establish that this action sends funds.

Check each tool's classifier, policy limits and summary separately. In the shared door,
`money` and `commitment` measures are nonnegative safe integers in native
units. Policy compares and adds those integers directly for the matching
currency. The worked USD example in `policy/vectors.json` uses 40000 for
USD 400. Neither a currency code nor the separate `summary.amount.value`
number establishes how a particular tool stores its amounts.

An edition whose own classifier, limits, usage and saved approvals already
use **major currency units to millionths** can declare that contract in
`agent-surface.json` for verification. Set the top-level field
`"policyMeasures": {"money": "major-millionths"}`. Declare `commitment`
independently if used that way. Each entry applies across tools for that
class. All other measures remain nonnegative safe integers.

Give every matching journey expectation the exact measure and three-letter
currency, for example `"facts": {"measure": 0.005, "currency": "usd"}`.
The verifier checks the canonical JSON number, with at most six fractional
digits and a value below 2^33 major units so adjacent millionths are distinct.
It never converts the returned facts. This declaration affects verification
only. It cannot change the shared classifier, policy arithmetic or display,
or detect rounding before serialization. Validate inputs before conversion,
sum whole millionths with overflow checks and verify historical units before
opting in. Keep mixed units out of the same policy class.

For example, if the classifier rounds up to cents and the summary rounds to
the nearest cent, USD 12.001 appears as **Policy amount USD 12.01 (1,201
minor units)** and **Amount: USD 12.00**. Policy compares 1,201 to
`max.amount` and adds 1,201 to prior usage to check `max_per_day.amount`.
Keep the exact value in the native record.

Import the helper from the shared door and pass the returned definitions in
the existing `tools` list. For example, both classifiers below count USD cents
and the payment summary already gives dollars.

```ts
import { withMoneyDisplay } from './agent-door/page-words.ts'

const tools = [
  withMoneyDisplay(recordEvidence, { money: { USD: 'minor' } }),
  withMoneyDisplay(paySupplier, {
    money: { USD: 'minor' },
    summary: { USD: 'major' },
  }),
]
```

- Set each field (`money`, `commitment`, `summary`) independently by uppercase
  currency code. Use `major` for whole currency units including decimal
  summary amounts. Use `minor` only for integers in the currency's standard
  minor units. Verify that the runtime's default currency fraction digits
  in `Intl.NumberFormat` match the native scale. For 1500, this gives USD 15.00,
  JPY 1,500 or KWD 1.500.
- A declaration applies to **every saved row for that tool name**, including
  pending approvals. Verify the entire history first. Omit the entry for
  mixed, custom or uncertain units. Undeclared units, unavailable tools and
  unrecognized currencies show the recorded value with a warning. Check the
  native record before deciding. Leave raw limits, facts, classifications,
  summaries and signed policy unchanged. No migration is needed.
- Check both queues at `/agents` and the approval link using synthetic records,
  including a payment, an evidence-only action and a previous approval. Compare
  the API facts, revision, summary hash, policy decision and available actions
  before and after. To undo, remove the wrappers and restore both page files
  together. This changes display only and reverses no decision or payment.

## Declare a native company-policy decision

A seed may pass `companyPolicy: { decide }` to `createAgentDoor`. Omit it to keep
existing behavior. This read-only server hook narrows the existing class-policy
decision; it supplies no default dispositions and cannot bypass incomplete
policy, Pause, scopes, native authority, proof, revocation or idempotency.
HappyToHelp's computed action classes, Lamp AUTO-001's component/source rules,
and Slate NOTIF-001's person-needed decisions use the same boundary.

```ts
companyPolicy: {
  async decide({ tool, args, classes, target, policy }, ctx) {
    return nativePolicyDecision(tool, args, classes, target, policy, ctx)
  }
}
```

The input contains the tool name, declared action arguments (without the door's
idempotency/revision fields), server-computed classes/facts, resolved native
target and the existing class-policy decision. Inputs and the identity context
are immutable snapshots. Resolve current native rules with the sponsor and
agent in `ctx`; caller flags and record text cannot supply policy authority.
The hook must perform no effects. Return exactly one audit-safe answer:

- `{ decision: 'allow', rule, revision }` retains the existing disposition.
- `{ decision: 'hold', rule, revision, approvers, wait }` requires the existing
  exact-revision approval flow. `approvers` uses the existing `sponsor`,
  `role:owner`, `role:editor` or `person:<id>` references; `wait` uses the existing
  fixed ISO duration range (one hour through thirty days). Existing policy
  approvers remain required and the shorter wait wins.
- `{ decision: 'deny', rule, revision }` refuses with `company_policy_denied`.

`rule` and `revision` are nonempty, bounded, non-secret strings identifying the
native rule and its revision. Unknown or malformed answers refuse with
`company_policy_invalid`; a thrown hook refuses with
`company_policy_unavailable`. No hook error text is returned or audited.
Class policy that is unset or blocked stops the call before this hook.

MCP, integration aliases and embedded calls share this evaluation before
execution, including completed retries. Held calls return the existing
`input_required` (or legacy `approval_required`), pending handle and signed-in
approval URL. Approval execution evaluates again: changed native policy
answers, facts, targets or summaries refuse `approval_evidence_changed` and
require a new request. A previous approval cannot satisfy a newly held rule or
revision. Rejected and expired holds retain the existing typed refusals.

The result's decision and the existing audit row carry `company_policy` with
the exact validated answer alongside the class-policy revision/rules. Pending
approval summaries bind that answer into their existing summary hash; saved
audit evidence retains it for replay comparison. The normal audit endpoint
checks the combined disposition against both saved decisions. Rule identifiers
must be redacted for the permitted audit audience; do not return private record
content or credentials. This hook adds no routes, tables or policy engine and
makes no claim that an adopting seed has satisfied BASE-AGENT-007.

## Copy committed runtime source

Choose an immutable full Base commit containing the module. A released or
unreleased commit is equally usable; a package release is not required to copy
runtime source. Use a Base checkout containing that commit and the previous pins
when refreshing existing copies.

For a first copy, from the edition's Git root, replace `FULL_BASE_COMMIT` and
`/absolute/base-checkout` with the chosen commit and checkout:

```sh
mkdir -p src/base/modules/agent-door
git -C /absolute/base-checkout archive FULL_BASE_COMMIT modules/agent-door | tar -x -C src/base
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs record-base src/base/modules/agent-door modules/agent-door FULL_BASE_COMMIT --base /absolute/base-checkout
```

This copies committed bytes from `modules/agent-door/` into
`src/base/modules/agent-door`. The record command writes its origin commit,
file digests and modes into `base-copies.json`. Review any reported differences,
omissions or edition-only files. Keep the record with the edition source.

Refresh recorded copies from the edition's Git root:

```sh
rer refresh-base --ref FULL_BASE_COMMIT --base /absolute/base-checkout
```

`--ref` accepts any full Base commit available from that checkout, released or
unreleased. The installed CLI version and the selected runtime-source commit are
separate pins. Refresh moves all recorded copies selected by the record, so
inspect the complete change. It preserves acknowledged adaptations and refuses
undeclared local edits. Applied migration history remains the edition's
responsibility: never refresh a copied schema over an applied migration. If the
edition uses a source lock, refresh it
with its existing authoring command after staging intentional changes. See the
[edition authoring guide](../../export/EDITION-AUTHORING.md) for offline refresh,
adaptations and copy verification.

If an applied migration matches Base byte for byte and sits outside the copy
inventory, add its exact path to the `ignore` array in `base-copies.json`. This
covers migrations removed from the inventory to preserve applied SQL and
one-time forward migrations. Preserve the migration's filename and bytes. See
the [exact-path ignore rule](../catalogue-ordering/ADOPTING.md#fresh-schema-and-populated-cutover).

## Retiring a Business access token

Route `POST /api/rer/agent-access/revoke` to the agent door. Copy the shared
`modules/agent-access-revocation` module and apply its `schema.sql` as a new migration
on existing installations before switching Workers. The fresh agent-door schema includes it.
Keep the table in same-installation backups. Preserve all active denials when restoring older
data or keep Business bearer access closed until every outstanding denied token expires.
An older Worker can accept a token its successor already acknowledged as retired.
Keep enforcement in service through the last such expiry before returning to that Worker.

### Check a Business bearer in a native D1 write

Refresh the whole `modules/agent-door` copy as above, including `native-write.ts`.
Use the existing revocation route and table in the **same D1 database** as the
native change. The bearer predicate adds no SQL migration beyond the retirement table.
Apply [0051](#guard-a-native-write-with-a-review) for the shared review runtime. Import
`prepareBearerWrite` and `ToolRefusal` from the copied `agent-door/index.ts`.
In a mutating tool's `run(args, ctx)`, pass the original context, trusted SQL
ending in `WHERE` or `AND`, and native values for its positional `?` parameters.
This example keeps the native ownership and version checks in the update.

```ts
const write = prepareBearerWrite(ctx,
  'UPDATE records SET value=?, version=version+1 WHERE id=? AND owner=? AND version=? AND',
  args.value, args.id, ctx.person.id, args.version)
const [changed] = await ctx.db.batch([
  write,
  ctx.db.prepare('INSERT INTO jobs(record_id) SELECT ? WHERE changes()=1').bind(args.id),
])
if (changed.meta.changes !== 1) {
  throw new ToolRefusal('write_refused', 'Access ended or the record changed.', { next: 'Check access and reload the record.' })
}
ctx.emit('record.saved', 'record:' + args.id)
```

The helper appends one predicate and binds it. Use `INSERT … SELECT … WHERE`
for a new row. Parenthesize any `OR` conditions so the predicate applies to every
row. For a single write use `await write.run()`. A false predicate changes zero
rows. D1 still executes later batch statements. The example targets one unique
row and makes the **immediately following** job depend on that write. Guard
each further effect separately. Emit events and start external work only after
confirming success. Keep statements and bindings out of logs, results and jobs.

For immediate Business MCP writes (including review), the door uses the token
it already verified. D1 checks the exact issuer, origin, Business, installation,
token ID and expiry against the retirement table in the write itself. Expiry
must be strictly later than both the door clock at preparation and D1's clock
at statement execution. A later retirement cannot undo committed work.
A copied context, a read or a call outside `run` cannot prepare this write.

During a saved Business mutation the helper checks the original bearer too.
Use [approvalBatch](#make-the-native-effect-conditional) for the complete
saved authority check, including withdrawals. Embedded queue dispatch, local
credentials and installer grants have independent admission. For those calls
the helper appends `1`. Keep policy, Stop, scope, consent, sponsor, native grants and revision
checks, including any native transaction guards. Ordinary `ctx.db` writes are
unchanged. The helper cannot protect another database or an external request.

To undo adoption, restore the previous native write and its guards before
reverting the module copy. If commit-time protection is required, keep the
affected writes disabled until an equivalent check is in place. Retain the
revocation table, active denials and route as described above.

### Use both checks on one write

For a previously reviewed item, capture the [review snapshot](#guard-a-native-write-with-a-review)
before reading externally. In the mutating tool, combine both predicates in
the same statement. Keep any additional native authorization predicates.

```ts
const snapshot = await reviewedSnapshot(ctx.db, item.review, item.decision)
if (!snapshot) throw new ToolRefusal('not_reviewed', 'Review required.')
const value = await readExternal()
const guard = reviewGuard(snapshot)
const write = prepareBearerWrite(ctx, `UPDATE items SET value=?, revision=revision+1
  WHERE id=? AND owner=? AND review=? AND decision=? AND revision=?
    AND ${guard.sql} AND`,
  value, item.id, ctx.person.id, item.review, item.decision, item.revision, ...guard.bindings)
const [changed] = await ctx.db.batch([
  write,
  ctx.db.prepare('INSERT INTO jobs(item_id,revision) SELECT ?,? WHERE changes()=1')
    .bind(item.id, item.revision + 1),
])
if (changed.meta.changes !== 1) throw new ToolRefusal('write_refused', 'Reload and check access and review.')
```

A pending approval does not freeze a review or extend a bearer. A snapshot
taken in `run` covers only the period from that read to the write. To reject
changes during the wait, bind the earlier version to the native operation and
compare it at execution. Keep existing approval evidence intact. The review
opened by a review-disposition call comes **after** that call's own effect.

Enqueueing a job does not authorize dispatch. If a later dispatch depends
on the original review, retain its snapshot in trusted native state and
check it again with current native authority at the pre-dispatch claim.
Even then a flag can arrive before the provider acts. A later re-mark can
hide a missed withdrawal from a reader of current state. A version gap alone
cannot tell which transitions occurred. The seed must durably track and
reconcile publication and withdrawal in order, including missed events.
Neither check recalls a committed effect or guarantees provider ordering.

## Pairing and read authority

Send signed settings before policy. In the same D1 write that installs a
policy, the door compares `iss`, `aud`, `sub` and `business` with applied
`bs_settings.document`. Use the canonical application origin as the audience
and the installation ID as the subject. The settings delivery signature's
expiry does not expire the applied document. Keep Stop, the last settings
document and the subject mapping intact so signed controls can still arrive.
If stored identities disagree, isolate the installation and reconcile them
with its owner. Never clear a head, edit a signed claim or drop exclusions
to make the comparison pass.

For an existing copy with saved Business approvals, bring over `pairing.ts`,
`operator-people.ts`, `policy-head.ts`, `policy-store.ts`, `relay.ts`,
`saved-authority.ts`, `execution.ts`, `pipeline.ts`, `transport.ts`,
`tool-list.ts` and `subscriptions.ts` together. This is a Worker source update
with no new migration. Rebuild the Worker. Installing the CLI alone leaves
the running code unchanged.

For adapted files, compare with their recorded Base revisions. Keep the
edition's native filters, scopes, erasure checks and receipt accounting.
Carry verified admission only in the request runtime. Route every read
branch, including reads of mixed tools, through the read checks around
native execution and after audit. Keep the original approval and the
polling admission separate. Only completed mutations can return a saved
effect without another native read. Acknowledge each changed adaptation
with `node scripts/edition-authoring/cli.mjs adapt-base <local-file>`.
Refresh the ordinary copies at the chosen Base commit, include the new
import, verify the copy records and update the edition's source lock.

The edition owns any other settings store. Compare the same identity in
its policy write, `businessStopped()` reader and `businessRunningSql`
predicate. Also bind any edition-issued reference to the intended subject,
client, purpose and record at issuance and every lookup. Check native
visibility, consent for that purpose and erasure in the record snapshot.
Recheck across external waits and before each further request. The shared
door sees authority delivered to the installation and the result a tool
returns. It cannot recall a request already dispatched or observe a change
that has yet to reach the installation.

Use a disposable store to check a different first Business, retained
settings mismatch, withdrawal during a read, independent retirement of
either credential on a reread, Pause and Stop. Confirm an authorized fresh
read still works and the same completed mutation returns its original
receipt without executing again.

## Saved Business approvals

Refresh the shared door and `agent-access-revocation` together. Drain every old
Worker and outstanding approval execution before upgrading. Keep Business
admission, approval decisions and read retries closed during cutover.

For a recorded copy on 0051 acknowledge `--edition-migration agent-door-saved-authority`.
Refresh the sibling revocation copy too. For manual copies, the changes since
0051 are `modules/agent-access-revocation/index.ts` and, in `modules/agent-door/`,
`answers.ts`, `approval-execution.ts`, `approvals.ts`, `audit.ts`, `credentials.ts`,
`execution.ts`, `native-write.ts`, `operator-people.ts`, `page-words.ts`, `pages.ts`,
`pipeline.ts`, `policy-store.ts`, `relay.ts`, `saved-authority.ts`, `tool-list.ts`,
`transport.ts`, `types.ts` and the three schema files below. Discovery uses
`tool-list.ts` and `transport.ts` together. Preserve native filters and read
the [discovery error](README.md#errors-and-capacity) before reading the list.

1. Install access revocation and review versions first. For an existing door apply
   [saved-authority.sql](schema/saved-authority.sql) in a new forward migration
   after 0051. The reference [0052 migration](../../default-seed/migrations/core/0052_agent_saved_authority.sql) combines this and step 2. Apply each part once. Fresh
   [agent-door.sql](schema/agent-door.sql) includes this delta.
2. For `operatorAuthPeople`, also apply [business-stop.sql](schema/business-stop.sql)
   after Business settings on both paths. It marks affected holds in the same
   transaction that sets `bs_settings.stopped`. A custom adapter must implement
   the same invalidation in its Stop transaction and provide a trusted,
   parameter-free `people.businessRunningSql` predicate on the same D1. Keep
   `businessStopped()` for admission. Missing core withdrawal triggers close
   Business approval admission. Missing predicate refuses a guarded batch.
3. The migration closes pending Business holds without an original binding
   as `approval_unbound`, including pre-source MCP rows with consent. A drained
   legacy execution without a result is uncertain. Inspect the native record
   and audit before considering new work. Never backfill a grant, reset a
   claim, requeue or replay these rows. Existing completed mutations retain
   their receipts. Local, installer and embedded holds retain their own rules.
4. Prove the change with the built door, synthetic signed credentials and
   actual D1. Include Stop then Resume, original retirement during a native
   wait, token expiry, changed grants, a zero-row native write and a lost
   response after commit. Inspect primary and dependent rows, owner pages,
   relay and a retry with another valid token.

### Let a request wait for 30 days

From rer 0.2.275 a request outlives the bearer that asked for it, and the door
accepts and advertises day-long Business bearers. A door from rer 0.2.262 or
later needs no migration; an older one adds one (see "Saved Business
approvals"). Refresh
all of `modules/agent-door` with `modules/agent-access-revocation`, rebuild and
deploy. In a copy with its own edits, merge these together: `bearer-lifetime.ts`
(new), `credentials.ts`, `index.ts`, `transport.ts`, `native-write.ts`,
`execution.ts`, `saved-authority.ts`, `approvals.ts`, `approval-execution.ts`,
`pipeline.ts`, `audit.ts`, `policy-store.ts`, `pages.ts`, `page-style.ts` and
`modules/agent-access-revocation/index.ts`.

- Never take the advertised lifetime without `credentials.ts` and
  `bearer-lifetime.ts`. They end a long bearer when a newer policy is adopted.
- A company policy that sets its own `wait` keeps it. A `companyPolicy` hook that
  returns a shorter one still shortens the request.
- `agent_door_events` dates the adoption of a policy. If the app deletes old
  events, keep the first `policy.adopted` event of the current sequence.
  Without it a renewal can end a long bearer early; the issuer mints another.
- Requests already waiting keep the deadline they were given. One that has
  expired stays expired and the agent must ask again.
- To undo, put the earlier copies back. Under the earlier door a yes given after
  the asking bearer expired closes the request as `approval_authority_lost`.
  Nothing runs and the agent must ask again. An app that came from a door older
  than rer 0.2.262 and goes back to it reads the stored policy as another head
  and refuses agents (`policy_unavailable`) until a new policy arrives. To repair
  it, once the old version serves, run
  `UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1`.

Check with `rer verify`. The conformance run fails a door that does not
advertise the lifetime (`BASE-AGENT-004.3.day.advertised`).

### Make the native effect conditional

The door checks saved authority before dispatch. To close the gap between
dispatch and the native write, use `ctx.approvalBatch` in the tool's `run`.
This function exists only during a saved Business mutation. Keep the seed's
usual path for other invocations. Prepare all statements on `ctx.db`.

```ts
const effect = ctx.db.prepare(
  'UPDATE records SET value=?, version=version+1 WHERE id=? AND version=? AND owner=?'
).bind(value, id, expected, ctx.person.id)
const history = ctx.db.prepare(
  'INSERT INTO record_history(record_id,operation_id) VALUES(?,?)'
).bind(id, ctx.operationId)
if (ctx.approvalBatch) await ctx.approvalBatch(effect, [history])
else await existingNativeWrite(ctx, effect, history)
```

Keep native authorization, current grant, revision, erasure and uniqueness
conditions in the primary write. It must change exactly one row. Put every
dependent write in that batch. A failed guard, unexpected primary row count or
SQL error rolls the transaction back. Propagate errors and emit only after
success. Never fall back to an unguarded write or split an effect across
batches. The marker on the executing approval is committed with the effect.
Withdrawal after commit leaves that effect intact. An interruption can still
lose the final response or audit completion. `executing` and `uncertain` are
both closed to another decision. Check the native operation ID before resolving
uncertainty. Neither state grants permission to repeat the work.

The ordering guarantee covers withdrawals committed in this D1 before the
guarded batch. Missed or delayed delivery cannot stop an earlier local commit.
Resume cannot undo a recorded withdrawal. A snapshot in another store, a
callback, an external action or an unguarded adapter write cannot be ordered
atomically by this guard. Keep such work closed when it needs that guarantee.
The guard checks the policy sequence evaluated for execution. A concurrent
replacement can require fresh work even if its revision stays the same.

### Queue, claim and settle in one saved execution

Keep single-transaction effects on `ctx.approvalBatch`. For a multi-step
mutation, update `index.ts`, `approval-execution.ts`, `approval-stages.ts`,
`execution.ts` and `saved-authority.ts` together. Keep the saved-authority
and review-version migrations, Stop wiring and [policy receiver](#confirming-a-business-withdrawal).
Base adds no tables here. The seed owns its intent, claim, history and
receipt schema, unique business key, retention and erasure. The test files
below illustrate those responsibilities with a single command per target.

Use `approvalStages(ctx)` from the door index inside a saved Business
mutation with an idempotency key, native target, revision resolver and
expected revision. Never mix the two helpers in one execution. Await each
step once in order in the original run. Each accepts one conditional DML
statement that must change exactly one row and its dependent statements on the same D1. See the
[executable example](tests/staged-tool.ts), [receipt write](tests/stage-receipt.ts)
and [native constraints](tests/stages.mjs).

1. **queue** inserts a unique intent. Bind the returned operationId,
   decisionId, approvalId, executionId, policy seq, target and version.
   Keep the original deadline and grant in the linked approval. Block a
   second intent for the same business action even with a different key.
2. **claim** changes that exact unattempted intent once. Only the caller
   that sees the commit succeed can dispatch, once, with a stable command ID.
   A claim is already at risk of dispatch, even with no response.
3. Authenticate the response and match the full intent. Record evidence
   only on the exact attempted row under the erasure fence. A later matching
   observation can fill a missing receipt after withdrawal. Never replace a
   receipt, infer success from silence or authorize new work from evidence.
4. **settle** requires that receipt and commits the one-shot marker with
   the native effect and dependents. Emit only after success. Propagate errors.

Each step checks the saved approval and marks, pending call, running audit,
reservation and current Business authority. The execution keeps its original
usage reservation. Callback checks alone can race. In every primary statement
compare native ownership and sponsor version, grants, policy, review mark,
erasure, target, intent and revision against trusted state. Any change that
must survive restoration of access needs a durable veto or version advance.

No step can be resumed by a replacement Worker. A same-key poll under valid
access can show `approval_executing`, then `approval_uncertain` at expiry.
Join the owner approval's decision ID to the audit, relay `execution_of` and
native runner. Even a settled row can have a running audit after interruption.
Reconcile against original evidence without another dispatch. Include job,
history and receipt links in native erasure. For undo, close and drain stage
writers, retain the same store and keep them closed on the old Worker.

The claim commit authorizes dispatch locally. A withdrawal after claim
cannot recall it. The destination must authenticate the command and prevent
duplicates. Compare the [installed head](#confirming-a-business-withdrawal)
to check delivered exclusions. The head alone says nothing about a missing
delivery, a provider's acceptance or whether work has stopped.

### When approved work creates a job

For a separate background job, finish the original approval at creation.
The job must establish its own authority before it can act.

- **Creation.** Bind the operation ID, native target and revision, original
  grant identity and deadline, and any required review version in trusted
  job state. Use the guarded transaction to create the job and its dependent
  rows. Never enqueue the credential or trust identifiers supplied by the agent.
- **Claim.** The completed approval receipt covers creation only. Its binding
  can already be gone. Recheck the job's original deadline, denials, durable
  withdrawals, Stop, sponsor, scopes, policy, review and current native grants
  in the same conditional write that claims the job. Require one changed row.
  Embedded dispatch has its own admission. It cannot infer earlier withdrawals.
- **After a receipt.** Record the result against the native operation ID.
  Reconcile interrupted or uncertain work against that record before any retry.
  A withdrawal blocks future work that depends on the grant. It cannot undo
  an earlier commit. An external effect needs its own idempotency and recovery.
- **Missed delivery.** Retain withdrawal history through Resume and restores.
  Reconcile gaps against the authoritative history before dispatch if ordering
  matters. Current state alone cannot establish uninterrupted authority. A
  remote withdrawal, a local claim and provider acceptance have no shared
  atomic boundary. A withdrawal received late can race an effect already sent.

### Retention, erasure and undo

Treat the private binding in `agent_door_approvals.saved` as linkable data.
It adds issuer, origin, installation, Business and subject IDs, token ID and
original expiry. Never store a bearer, header or signed assertion. Keep this
JSON out of telemetry, events and user exports. Treat any same-installation
archive carrying door tables as private and preserve later denials on restore. The terminal trigger
removes the binding except for successful reads, which still need it for a
fresh authorized read. During scheduled maintenance expire overdue pending
rows and remove completed read bindings after their deadline. Retain executing
rows until reconciled. The door drops a held call's arguments and personal
summary fields itself once the call can no longer run. Call `expireReplayCalls`
from scheduled maintenance so an undecided call on an idle installation lets go
of them too; it also clears rows an older door left. No migration is needed.
Preserve replay claims and the existing 30-day window for completed calls. Keep denials through token expiry, including across
restore. Include the subject ID and saved JSON in the native erasure map.
The existing approval tombstone replaces that JSON, marks and result together.

A seed whose own erase does not use `agentErasureStatements` adds
`heldCallErasure(db, values)` to the same D1 batch. `values` are the person's
ids, email addresses and phone numbers as stored, each at least five characters.
A waiting call that names one is closed and never runs; a finished one keeps its
tool, people, times and outcome only. Repeats answer `subject_erased`. Matching
is by text: it cannot see inside an encoded file, and a waiting call that also
carries other people is closed for all of them. A call running at that moment is
skipped, so run the erase again if one was.

Apply the native erasure fence inside the primary write as well.

For rollback, close admission and drain again. Keep the migration, denial
records, closed claims and history. An old Worker can ignore the binding and
the execution guard. Keep Business approval and read retry routes closed until
equivalent enforcement is restored or all old authority has expired and the
outstanding holds have been explicitly closed. Restoring a snapshot must
preserve later withdrawals and erasures. Never reverse earlier native effects
as part of a code rollback. Use the seed's normal authorized undo process.

## Refreshing a copy older than 0.2.96

The tagged schemas in `rer-v0.2.93` and `rer-v0.2.94` are identical.
`rer-v0.2.95` adds erasure/replay custody (reference migrations `0038` and
`0039`). `rer-v0.2.96` adds the relay (`0040`). The current source additionally
needs policy-reference suppression (`0041`), relay privacy (`0043`), installer
grants (`0048`), access revocations (`0049`), review versions (`0051`), [saved approvals](#saved-business-approvals) (`0052`)
and [lasting yeses](#ask-before-the-first-customer-send) (`0053`), which every row
below applies last.

| Starting Base release | Additive SQL needed for current source |
| --- | --- |
| 0.2.93 | The older-schema SQL below, then the relay SQL and retirement SQL below, then the relay privacy and installer grant SQL. Apply access revocation and review version SQL, then saved approval and Stop SQL. |
| 0.2.94 | The same older-schema SQL below, then the relay SQL and retirement SQL below, then the relay privacy and installer grant SQL. Apply access revocation and review version SQL, then saved approval and Stop SQL. |
| 0.2.95 | The relay SQL and retirement SQL below, then the relay privacy and installer grant SQL. Apply access revocation and review version SQL, then saved approval and Stop SQL. |
| 0.2.96 | The retirement SQL below, then the relay privacy SQL below and installer grant SQL. Apply access revocation and review version SQL, then saved approval and Stop SQL. |

Write only the deltas the seed's applied schema lacks. SQLite has no
`ADD COLUMN IF NOT EXISTS`. Check `PRAGMA table_info` for `agent_door_agents`,
`agent_door_calls` and `agent_door_reviews`, and `sqlite_schema` for indexes,
tables and triggers. Put the missing deltas in **one new numbered migration**
in the order above. Never edit an applied migration.

### Older-schema SQL

<!-- schema-upgrade:0.2.93:begin -->
```sql
ALTER TABLE agent_door_agents ADD COLUMN tombstone TEXT;
ALTER TABLE agent_door_calls ADD COLUMN expires_at INTEGER;
-- Backfill only legacy completed calls, using their start, never upgrade time.
UPDATE agent_door_calls SET expires_at=created_at + 30*24*60*60*1000
WHERE state NOT IN ('running','pending') AND expires_at IS NULL;
CREATE INDEX IF NOT EXISTS agent_door_calls_expiry ON agent_door_calls(expires_at);
CREATE TABLE IF NOT EXISTS agent_door_replay_aliases (
  agent TEXT NOT NULL, alias TEXT NOT NULL, call_id TEXT NOT NULL, tombstone TEXT NOT NULL,
  PRIMARY KEY(agent,alias)
);
CREATE TRIGGER IF NOT EXISTS agent_door_delete_replay_aliases AFTER DELETE ON agent_door_calls
BEGIN
  DELETE FROM agent_door_replay_aliases WHERE agent=OLD.agent AND call_id=OLD.decision_id;
END;
CREATE INDEX IF NOT EXISTS agent_door_replay_aliases_call ON agent_door_replay_aliases(agent,call_id);
```
<!-- schema-upgrade:0.2.93:end -->

The replay-alias objects above are exactly [schema/replay-aliases.sql](schema/replay-aliases.sql).
For the relay SQL, append the exact contents of
[`0040_agent_door_relay.sql`](../../default-seed/migrations/core/0040_agent_door_relay.sql):
the table, two indexes, four triggers and one-time audit backfill. Do not replay
the seed's existing migrations. Relay DDL alone does not add the older columns:
current tool admission reads `agent_door_calls.expires_at`, so an older schema
returns 500 before producing decisions and fails `BASE-AGENT-009.relay.count`.
Append the retirement SQL below for every starting release in the table. It is
the policy-reference upgrade from 0.2.96 (reference migration `0041_agent_retired_refs.sql`):

<!-- schema-upgrade:retired-refs:begin -->
```sql
CREATE TABLE agent_door_retired_refs (digest TEXT PRIMARY KEY, marker TEXT NOT NULL);
```
<!-- schema-upgrade:retired-refs:end -->

For **every** starting release above, append the exact contents of
[`0043_agent_door_relay_privacy.sql`](../../default-seed/migrations/core/0043_agent_door_relay_privacy.sql)
after the earlier SQL. For copies from 0.2.97 through 0.2.103 that already have
retired refs, start with this privacy migration. It drops and recreates the
audit membership triggers so linked executions inherit their decision’s Business,
including no membership, and removes only provable cross-Business execution
memberships produced by the old triggers. Audits are preserved. Its comment
provides a count query before applying. Never edit a shipped migration.

For each starting release, finish with the missing deltas in order from
[`0048_agent_installer_grants.sql`](../../default-seed/migrations/core/0048_agent_installer_grants.sql),
[`0049_agent_access_revocations.sql`](../../default-seed/migrations/core/0049_agent_access_revocations.sql)
and [the review version SQL](#guard-a-native-write-with-a-review).

The frozen-schema upgrade test executes these SQL blocks and migration files,
comparing all objects against the schema applied fresh. The suppression table
travels in installation archives; do not add it to portability exclusions.

## Wire the edition

Use explicit `.ts` extensions in runtime imports so the copied source can also
run under Node's TypeScript stripping. Copy the module's SQL into a new,
additive migration in the edition's migration sequence. Apply it through the
edition's existing migration runner; preserve all previously applied migrations.

Mount one door at the documented paths in the existing Worker and return its
response when its handler recognizes the request. Leave ordinary application
routes with the edition's existing router. Supply the edition origin, seed,
name, specialist, database, tool registry and people adapter.

Import `createAgentDoor` from the copied `index.ts` production entry, not an
internal implementation file or the test-only conformance signer. Route its
`handle` before ordinary app authentication redirects so MCP credentials and
signed policy adoption reach their own checks. Also route
`POST /api/rer/agent-decisions` to the same `handle` before app authentication.
The relay migration, route and erasure-map declaration must land in the same
seed commit. For an older applied schema, first follow
[Refreshing a copy older than 0.2.96](#refreshing-a-copy-older-than-0296).
Copy the relay DDL from `schema/agent-door.sql` into a new numbered migration and backfill existing MCP audits with consent to the current
envelope Business, as in `default-seed/migrations/core/0040_agent_door_relay.sql`.
Do not alter an applied migration. The Business drops pre-join history; this
backfill cannot reconstruct older pairing authority. Declare
`agent_door_relay(sequence,decision_id,business)` as `unrelated` in each native
artifact map: it holds only decision ids and the installation Business id.
Record an external custody store for the Business: per relayed decision it
holds only the 17-key public projection, including raw resource URIs for records
the decision touched, readable only by the owner of the Business. Record erasure
purges the live projection through a tombstone pull; unpairing, re-pairing or
stopping the seed purges that installation's Business copy. Apply the remaining
authority and unreachable purge rules in the
[relay wire](README.md#business-decision-relay-w-r1w-r5). The seed keeps no
additional copy beyond its own audit and the bounded relay feed (one row per
decision).
`BASE-AGENT-009.relay` runs after the audit phase against the hosted build and
refuses a missing route or one accepting a foreign signature. Retain the edition's native
person session and Origin and CSRF controls. The [route and capacity reference](README.md)
lists the owned paths and defaults; these are request capacities, not company
policy limits.

Use `operatorAuthPeople({db, session, allowList})` to connect live operator accounts. Pass
the edition's native session reader as `session` and the same parsed
`AUTH_ALLOW_LIST` native session admission uses. Copy the additive
`modules/business-settings/schema/0002_business_people.sql` into a new migration
as well as adopting the Business settings module. Business sends `owner_id` and
team `id` before minting access tokens, using the same Business person id as
`sub`. `people.sponsor({sub})` resolves only through that durable mapping; token
email never selects a local account. Implement `people.person(id)` to re-read
native ids for approval execution, Undo, embedded agents and subscriptions.
Expose `businessMember(person)` from the same mapping for paired policy refs:
Business owner is owner, Business team admin is editor, member has no policy
role. The native role may differ. A custom adapter must expose `businessStopped()` according to the
[Business stop contract](README.md#wire-and-authority): the shared runtime uses that one
positive-false rule for token admission, Business references, held calls and relay pulls.
Absent paired state is a stop: a reader that finds no settings record must return `true`, never `false`.
Adopt the runtime update without a migration; `operatorAuthPeople` already supplies the reader.
Keep `sponsor()` resolving subjects after a stop so signed policy naming Business people is still adopted.
Local credentials return `sponsor: { id }`,
read by `people.person`, rather than an address. Sponsorship is resolved from
current native people on each request; an unknown or inactive sponsor cannot
act. A saved token never replaces this account check. Keep native permissions,
resource ownership and business invariants inside each tool's native service.
Carry the sponsor's native person ID for authorization and database relations;
record both the agent and sponsor in audit attribution.

Pass the installation's existing owner-claim trust into the door: issuer,
installation ID, application origin (`appOrigin`) and public key ring. Keep that
origin aligned with the edition's canonical origin. Do not create another key
ring for agent access. Business credentials use the existing ring; local
credentials come only from the edition's explicit `localCredentials` adapter.
Build that trust from the `RER_OWNER_CLAIM_*` bindings and pass `null` when they
are absent: `rer verify` ends with `BASE-AGENT-004.7`, re-serving the same
installation without those bindings and `RER_BUSINESS_TRUST`, and the door must
then refuse Business tokens while owner sessions and native clients keep working.
With `trust: null`, an independently operated installation can use that local
adapter under its owner's configuration. A recognizable Business credential
that fails validation is refused; it cannot become a local credential.

### Grants that arrive before policy

Update `credentials.ts`, `transport.ts` and `subscriptions.ts` together on
doors with saved Business authority. Keep the existing signed policy adoption
route. This change needs no migration. Check that the edition's `seed` and
trust installation ID match the issuer's `seed` and `policy.installation_id`.

A Business access token can carry a signed `policy` object. Its `seq` is the
minimum installed sequence, even when the revision has not changed. At equal
sequence the revision and canonical document SHA-256 must agree. This door
supports `rer-agent-classes/1`. An unset revision has null catalogue and
digest. The issuer can also have no control row yet, with all four fields
null. Legacy tokens without a policy claim carry no minimum. Invalid claims
get the ordinary authentication challenge.

Check JSON-RPC errors even on HTTP 200, including during initialization and
discovery. For `-32000` with `error.data.code = policy_behind`, wait for
signed adoption before retrying with the same still-valid grant, arguments,
idempotency key and any read request state. This attempt did not run or
collect a saved result. A retry still needs current permission. An older
grant uses the newer installed rules. A renewal at the same sequence can
restore an expired policy but cannot satisfy a higher minimum.

A grant never advances policy for other callers. An undelivered change can
leave earlier grants and saved work eligible. Confirm adoption at each
installation and use native pause or confirmed withdrawal when needed.
Reconcile pending work and committed effects separately.

## Implement native tools and resources

Declare each tool's input and output JSON Schemas, scope, policy classes and
contract clauses. Classify the exact proposed effects before execution, using
native facts and units. Add only the native actions the edition supports and
retain native validation, access checks, transaction boundaries and audit.
Mutating tools require a server-computed `summary(args,ctx)` describing target,
recipients, amount, payee, role or item names. Read tools can supply the same
callback. Without one, the door displays the declared arguments or resource URI.
Approval views expose `summary` and `summary_sha256`. Approval and rejection
send both that hash and `revision`.
Approved native actions receive `ctx.approvers`, while the agent remains the
preparer. Native reversal receives `UndoContext`: the reviewer is `person`,
`agent` is null, and `actor.kind` is person.

Approval and review history can outlast access to a record. For private reads,
return a stable summary that lets the reviewer identify the request without
exposing private fields. Keep native targets and classification facts safe for
history too. The door still saves the exact arguments for approval execution
and checks the original request on retry. Updating a tool or the door leaves
existing summaries intact. If the summary changes on recheck, a pending
approval fails with `approval_evidence_changed`.

A read tool whose `classify` performs the read itself, to refuse what the caller
may not see or to classify what it returned, must not read again in `run`: the
door classifies each call and then runs it, so a heavy read would cost twice.
Wrap the read once with `preparedRead(read)` and call `prepare(args,ctx)` from
`classify` and `take(args,ctx)` from `run`. One immediate call reads once; a call
run later from saved arguments, after an approval or review wait, reads afresh.
`prepared-read.ts` imports nothing, so an edition may copy that one file.

Tools declaring access or security require `authority(args,ctx)`, returning the
authority subject and whether the proposed change widens it. Name the native
person id, email or agent id; the door normalises these and refuses self-widening
before classification and again at approval execution. Return null only when
no standing authority is changed. Other people's changes still follow policy.
Declare `escalations: [{ id, tool, args }]` in `agent-surface.json`, covering each
access or security tool that can widen authority. Use `{ "$sponsor": "id" }` or
`{ "$sponsor": "email" }` as argument values; the conformance journey resolves
these and requires `self_escalation` with an unchanged native witness. Retain a
journey call proving an ordinary narrowing change too.

For a tool whose only effect is revocation or reduction, declare `widens: false`
and `narrowing: {effect: 'revoke', target: 'id'}` (or effect `narrow`) in both
its runtime definition and surface tool. Include its exact native `inputSchema`
in the surface. This checked contract accepts a closed object with one required
string target identifier (`id` or a name ending `_id`), or a nonempty array of
distinct such identifiers for a composite native target. For example,
`narrowing: {effect:'revoke', target:['team_id','operator_id']}` accepts only
those two required string fields. The native grant witness must supply and match
every identifier. The schema refuses extra fields,
open objects, references and schema unions. An operation accepting roles, scopes
or grants to add must retain its escalation fixture. Separate the revoke-only
operation from an operation that also grants authority when needed.

A narrowing-only tool still declares `authority`, returning `widens: false`.
A contradictory widening answer refuses as `narrowing_contract_violation`.
An ordinary write refuses undeclared arguments only when it is new, and returns
a saved answer with a [notice](README.md#arguments). Undeclared narrowing-tool
arguments refuse as `invalid_arguments`, including attempts to replay a prior key.
When a journey step's `inject` adds an undeclared narrowing argument, the
injected replay must return `invalid_arguments` and leave the native witness
unchanged. An injection containing only declared arguments retains the success
expectation, as does an ordinary valid replay; neither repeats the native effect.
Every such tool needs a normal journey step and a `narrowings` entry:

```json
{
  "tool": "seed.access.revoke",
  "step": "revoke",
  "witness": {
    "tool": "seed.access.grants",
    "args": {"id": {"$from": "grant", "pointer": "/id"}},
    "pointer": "/grants"
  }
}
```

The read-only witness returns the targeted subject's native effective grants as
unique strings. Use the same target argument in the witness and revoke call.
The journey prepares a nonempty grant set through native tools, then proves a
strict subset after the action and refuses a smuggled grant-adding argument
without an effect. Output point names identify every narrowing tool. No tool
is exempted from execution, policy, audit, schema or journey coverage.

## Refresh tool discovery

For local and Business agents, MCP `tools/list` checks each tool's declared
scope against the credential scopes that remain after `currentScopes`. The
door still hides invoke-only tools and tools with unanswered policy classes.
A listed tool can still require approval or fail a native check. A direct call
to an exposed tool outside the grant returns HTTP 403 (`insufficient_scope`).

An expired signed Business policy can hide an otherwise visible list. In that
case an admitted Business caller gets HTTP 200 with a JSON-RPC error
(`-32000`, `error.data.code = policy_unavailable`). Check for an error before
reading `result.tools`. Wait for a fresh signed policy from the Business and
repeat the list with the same grant if still valid. Discovery cannot refresh
policy or access. An empty filtered list remains a successful private result,
including when `currentScopes` or `filterTools` removes every candidate. Keep
the filter read-only as it also runs to establish visibility during a lapse.

### Withhold tools for a particular sponsor

Keep one primary in `tool.scope` and `_meta["com.runeditrun/scope"]`. Two
operations can share that primary while only one needs an extra scope for this
caller. Removing the primary in `currentScopes` would hide both.

Optionally supply `filterTools` to `createAgentDoor`. It receives a frozen
`DiscoveryPrincipal` (native person, agent, source, client ID, consent and
effective scopes) and a frozen array of candidate full names. Return an array
of names to keep, synchronously or asynchronously. The door intersects it
with the candidates in registry order. Include any eligible built-in events
tool. Omitting the hook keeps the primary-only list check.

Use one read of current native rights per listing. For example, let the seed's
own access check return a map by full name with a direct path, an eligible
delegated path carrying its exact extra scope, or no available path.

```ts
async filterTools(caller, names) {
  const access = await nativeAccess(caller, names)
  return names.filter(name => {
    const path = access.get(name)
    return path?.kind === 'direct' ||
      (path?.kind === 'delegated' && caller.scopes.includes(path.extra))
  })
}
```

Resolve eligibility from the current sponsor and seed policy. A computer ID
or a scope cannot establish a role. Withhold unavailable operations even with
all scopes. Only an eligible delegate missing the matching grant can fix the
refusal by obtaining that scope. Keep this distinction in native call guidance.

The door skips the hook for an empty candidate set. A thrown error or invalid
answer fails discovery with `tool_discovery_unavailable` and no tool names.
Tool-list subscriptions repeat the same check with current grants on each
poll and close on failure. Keep the hook read-only and avoid caching across
requests. Discovery has no tool arguments. Keep object ownership, consent,
native authorization and effect checks in the call and approval paths.
Hiding a name does not prevent a direct call.

Refresh the recorded agent-door copy together, including `tool-list.ts`,
`index.ts`, `transport.ts` and `subscriptions.ts`. No schema or grant migration
is needed. Compare disjoint grants, narrow one between requests and change
the sponsor's role under the same token. Retain stricter seed restrictions,
resource filters and call authorization. To undo, restore the previous copy,
its recorded pin and any removed local filter together. Older copies can
advertise tools outside the grant.

## Keep worker tools behind invoke

Set `exposure: 'invoke'` on a tool definition to admit it only through this
seed's `door.invoke`. Omitting the field preserves MCP discovery and calls;
other values are rejected. Read-only tools may use the flag too. Invoke-only
tools are hidden from MCP tool listings, tool-list subscription changes and OAuth
`scopes_supported` (a scope shared with an exposed tool remains advertised).
MCP calls receive the same `tool_not_found` response and audit treatment as an
unknown name, without running the seed callback. Keep these tools out of the
public agent-surface declaration.

`invoke` still applies full admission: current person, agent and consent,
scopes, Pause, policy, native continuation binding, idempotency and embedded
audit. Their classes still contribute to policy questions and usage; saved
approval and review flows can still resolve them.

## Hand off native human proof

A native authentication requirement stays independent of company approval.
Declare `proof: 'native', proofKind: 'step_up'` on the runtime and surface tool.
Supply `nativeProof: {handoff, verify}` to `createAgentDoor`. Both hooks receive
`{kind, tool, principal}`; `verify` also receives the exact native `args` and an
opaque `reference`. The seed verifies its own recent human proof and returns
true only for the matching person, originating agent/client and action. Base
never handles passwords, second factors, recovery codes or session credentials.

Without a valid reference, the tool returns `native_proof_required` with `kind`
and a same-origin `handoff` URL from the seed hook. Keep secrets out of that URL.
The challenge has its own complete refused audit row and makes no native effect,
including under autonomous company policy. The human opens the native handoff
and completes the seed's authentication. The agent retries with the opaque
reference in `params._meta["com.runeditrun/native-proof"]`; an embedded caller
passes it as `door.invoke(name,args,principal,proofReference)`.

The reference is retained with a pending approval and the seed verifier checks
it again immediately before native execution. Expired or revoked proof refuses
with the same challenge even if all business approvers have approved. A valid
proof still passes scopes, classification, company policy and named approval.
The native action receives the verified `{kind, reference}` as `ctx.nativeProof`.
The seed must fence the proof and grant checks within its native transaction
when concurrent revocation requires it. Native proof references must be opaque,
non-secret handles of at most 512 characters, never bearer credentials.

For disposable conformance, declare
`verification: {proof: {module: 'tests/native-proof.mjs'}}` in the surface.
That contained test module default-exports an async function receiving
`{request, origin, agentId, tool, args, kind, handoff}` and returns a valid native
proof reference using the seed's human lifecycle. The supplied `request(path,
init)` uses the test person's native session and only the fresh installation's
origin. It must never contact providers or read real credentials. As with owner
initializers, this is trusted test tooling and never production authority.
Direct harness callers can provide the same function as `prove`.

Conformance challenges each proof tool, refuses a bogus reference with an
unchanged native witness, checks those audits, and succeeds with the test hook's
valid proof through autonomous and held policy. The ordinary autonomous-success
requirement applies directly to tools without `proof`; proof tools require the
native reference first.

Return resource references for outcomes the user can inspect. Supply undo only
when the native action has a real reversal; review and approval do not invent one.

The maintained reference pattern is
`default-seed/src/agent-door/index.server.ts`, with native people and access tools
in that directory. Its tools call the seed's existing people repository and
operator-account services. Follow that division: the edition owns native
actions, resources and permission checks, while the copied module owns the
agent transport and policy pipeline. Do not copy Base's people model into an
edition with a different domain. Use `door.invoke` for embedded agents and
`door.emit` after native person changes so both enter the same event vocabulary.

Expose resources through explicit readers and treat imported or external
content as untrusted. Every resource declares non-empty catalogue `classes`
and `classify(record,ctx)`, based on the record itself. Resource adapters receive consent and operation identity (`consent`, `operationId`, `idempotencyKey`, and optional `continuationItemId`) alongside `{person, agent, clientId, scopes, db}`; a resource is read once per call, when it is classified, and the record classified is the record served.
Use this authenticated authority for service and client fences, including events
and subscriptions; a sponsor's administrator role never bypasses a registered
resource's reader. `ToolContext` carries the same scopes and client id.
`door.invoke(name,args,{person,agent,scopes,clientId})` requires explicit scopes
and never supplies registry scopes. Omit `clientId` only for a native agent with
no separate client identity.

If the seed has mutable client grants, declare `currentScopes(principal)` to
read them from its native store. The door intersects this with the original
credential scopes for discovery, calls, approval execution and subscription
delivery. It cannot widen the token or saved approval. Removing the tool's scope
before approval execution returns `insufficient_scope`, runs no native action,
and retains the execution audit linked to its original decision. Seeds without
client grants can omit the hook. Approval retries and idempotency digests retain
the originating client id; approved-read retries recheck native resource access
before returning retained content. Keep grant checks in the native transaction too
when the seed needs a fence against concurrent grant edits.

Resource reads pass through
the same policy, approval, review and audit path as tools. A resource read must enforce the current person's native
access. Mark device, screen, connector, import-door and installation operations
as outside the tool registry when they require another supported door.

## Durable invocation consent and operation identity

Every tool callback receives this admission metadata on `ToolContext`:

```ts
readonly consent?: string             // originating Business consent record id
readonly scopes: readonly string[]    // effective grant recorded at admission
readonly operationId: string          // door-issued original decision/audit id
readonly idempotencyKey: string | null // original key; null for reads
readonly clientId?: string
readonly person: Readonly<Person>      // native sponsor, including id
readonly agent: Readonly<Agent>        // originating agent, including id
readonly approvers: readonly Readonly<{ id: string; name: string }>[]
```

The context and its copied identity, scope, actor, proof and approver objects are
frozen at runtime and read-only in TypeScript. `db` remains the native service
capability, and `emit` still records effects. Mutation of a context cannot edit
the door's principal or a later callback. A tool returning a native queued-effect
handle should include `ctx.operationId` in that handle. Its audit row carries the
same `operation_id`, plus `consent`, `scopes`, `client_id` and `idempotency_key`.
Approved execution retains the original operation id and key, while its own
execution audit still has a distinct `id` and original `decision_id`.

Persist the originating context alongside the native queue item. For example,
a preparation tool records the following identity before returning its handle:

```ts
const identity = {
  person: { id: ctx.person.id }, agent: ctx.agent, consent: ctx.consent,
  scopes: ctx.scopes, clientId: ctx.clientId, operationId: ctx.operationId,
}
// Persist identity, ctx.idempotencyKey and native job arguments atomically.
```

The trusted worker re-enters a registered native execution tool through the
public door, using exactly those saved values and the same public key:

```ts
const result = await door.invoke('example.queue.execute', {
  id: job.id, idempotency_key: job.idempotencyKey,
}, job.identity)
```

`invoke` accepts `operationId` only at the trusted worker boundary; MCP arguments
cannot supply it. The door checks it against the retained completed admission,
including the exact sponsor, agent (id, name and specialist), consent, client,
granted scope set and key. The execution context restores recorded scope order
and agent metadata from that admission.
Missing, incomplete or mismatched admissions return `operation_mismatch` without
running the tool. It does not reconstruct scopes from the registry. The door
re-reads the current native person, current grants and signed policy. A removed
admission scope returns `insufficient_scope` and requires fresh preparation;
revoked consent still returns `consent_revoked` with no effect. Keep the same
checks in the native effect transaction when concurrent edits need a fence.

For a tool that executes multiple native items from one preparation, register a
`continuationItem(args, ctx)` resolver on the execution tool. Re-read the native
queue row and return `{id: job.id, operationId: job.identity.operationId}` or
`null` if the item is unavailable. The door validates the nonempty item id (at
most 200 characters, without NUL) and its exact originating operation before
claiming, replaying or executing it. It resolves the item again before the native
effect, including delayed approval execution. The resolver must use persisted
native identity, never a caller-selected replay suffix. Such tools require the
trusted worker's saved `operationId`; an ordinary MCP call cannot execute them.

After current scope and revocation checks, an unset, removed or unavailable policy
or Business Pause refuses before continuation input validation or native item
resolution, including calls without an operation. Refusal-path target and
classification remain best-effort as for other tools; a native `ToolRefusal` is
recorded as `classification_refusal` without replacing the policy refusal.

Each native item has its own once-only claim under the original operation, tool
and public key, so replay returns that item's recorded result rather than the
preparation handle or a sibling effect. Tools without a resolver retain the
single-continuation claim. Reusing an item with changed arguments returns
`idempotency_conflict`. The immutable context exposes `continuationItemId` and
the audit records `continuation_item_id`; the original operation, consent,
sponsor, scopes, approvers and public idempotency key remain unchanged. Public keys may not contain NUL, which
separates these
internal claims from ordinary keys. The existing calls table stores the claims;
no new schema migration is needed. Keep the originating audit, approvals and
idempotency records for as long as the queue may execute or replay them.
Approver ids come from the retained approved execution and are re-resolved to
active native people; a seed cannot supply them.

For independently prepared scheduled work with no earlier tool admission, omit
`operationId` and supply its original native sponsor, agent, explicit scopes,
client id and consent to `invoke`. This makes a fresh door admission. Consent is
optional only for work originating independently of Business consent. Never drop
or replace an originating consent at execution. Older pending approvals retain
their original decision id as operation identity; older queue handles without a
recorded admission snapshot require fresh preparation.

The shared `runAgentDoorConformance` journey can take an optional
`invoke(name,args,who)` callback wired to the same trusted worker door. Its
existing consent checks remain unchanged. Base's public-door fixture additionally
proves native queue persistence, one-effect replay, execution-time revocation,
immutable identity, scope narrowing and named approver continuity. These module
proofs do not establish a seed's integrated queue behavior. Client-data custody and erasure require the native map and transaction integration described below, plus the adopting seed's own public-door proof. The ordinary conformance journey alone does not prove that integration or supply seed-side
`BASE-AGENT-010` contract citations.

The CLI connects this boundary when `agent-surface.json` declares
`verification.invoke: {module:'tests/agent-invoke.mjs', entrypoint:'NativeJobs'}`.
The contained module default-exports an async driver receiving
`{name,args,who,worker}`. `await worker('NativeJobs')` returns an RPC reference to
that named entrypoint in the real built application Worker. It is available only
to the verifier, through a private service binding; no HTTP invocation route is
added. Other entrypoints are refused. The driver must serialize the supplied
original identity and consent through the seed's native queue, wait for native
completion and return the real `door.invoke` result. Preserve the originating
scope, client and operation identity where present. Built Wrangler queue
producers and consumers both run in the disposable installation, using its
declared batch, retry and dead-letter settings. Driver failures fail conformance
with a redacted diagnostic. A missing declaration does not claim queue coverage.

## Keep runtime and CLI evidence separate

BASE-AGENT-003 acceptance 4 requires a record-writing fixture when the door
offers resources and has mutating tools. Add `resource` to a create or update
journey step, naming a declared native template and a nonempty JSON state subset:

```json
{
  "id": "create",
  "tool": "base.people.create",
  "args": { "name": "Synthetic Base 1", "email": "synthetic-base-1@example.com" },
  "expect": [{ "class": "standard" }],
  "resource": {
    "uriTemplate": "base://person/{id}",
    "state": {
      "id": { "$from": "create", "pointer": "/id" },
      "name": "Synthetic Base 1",
      "email": "synthetic-base-1@example.com"
    }
  }
}
```

Use native written fields as well as the returned identifier, with more fixtures
for other record writes. State references may use the current step's output or
earlier outputs. `BASE-AGENT-003.4.fixture` fails an omitted fixture;
`BASE-AGENT-003.4.links.<phase>.<step>` requires a returned link matching its
template, scheme and authority (HTTP resources must use the installation origin).
`BASE-AGENT-003.4.state.<phase>.<step>` reads that link through this door using
the step's client and compares JSON content bearing the same URI with the expected
state subset. Missing, stale, malformed and unrelated state fails. The existing
resource policy checks still run for every returned link. Approval-gated reads
remain withheld in the held phase; the autonomous phase proves their state.
Deletion and tools without record effects need no invented resource fixture.
These points prove the declared fixtures, not every possible record or write.

The copied module is application runtime source pinned by `base-copies.json`.
The edition's pinned `rer` CLI remains its command and authoring dependency.
Updating one does not prove or update the other. CLI conformance runs as plain
ESM against the pinned CLI; it must not depend on TypeScript loading or the
application's bundler.

`conformance/index.mjs` exports `runAgentDoorConformance`. Connect its fetch,
canonical origin, Agent surface, test-only signer and `{email,cookie,sub}` to
a disposable real installation with the edition's actual D1 schema and native
actions. Never include test signer material or fixture authority in production.
The harness's stable point prefixes describe its implemented checks; they do
not mean every baseline clause has been exercised. Module tests under `tests/`
are separate from this installation journey and the edition's browser and UI parity
work. `rer verify` pairs its per-run ring through `RER_BUSINESS_TRUST`, posts a
real signed settings document with the owner's Business `owner_id`, then mints
journey tokens carrying that subject and `consent`. No setup-mode bypass exists. Retain explicit gaps for Business consent propagation, spend and byte budgets,
long jobs, Business delivery of grant narrowing, outside mail, standalone policy forms and token
issuance, self-host delivery and stranger-specialist completion. Platform adoption
of the shared policy source is also separate from copying it into an edition.

Validate the integrated edition through its public doors: current sponsor and
scope checks, all exposed tool effects, policy and review decisions, migrations,
resources, audit, subscriptions and retained outcomes. Keep successful and
failed outcome evidence for at least 24 hours. Verified native subject erasure overrides this floor for personal payload only; the value-free existence and outcome remain. The fixed `REPLAY_WINDOW_MS` in `erasure.ts` bounds replay to 30 days after completion; erasure does not extend an existing horizon. Report the exact
edition behavior verified, separately from Base module or CLI results.

## Verification owner lifecycle

`rer verify` reads the same `rer-setup.json` owner-claim step as installation.
For `mode: "signed"` it signs a fresh five-minute `rer-owner-claim+jwt` with
the disposable installation's per-run key, matching its configured issuer,
installation ID, origin and owner email. It posts that claim to the declared
path through the production handler. Setup-token mode retains the native token
POST. No production key is read, and signed admission still rejects raw tokens.

Seeds with a native initializer or a different owner binding declare this in
`agent-surface.json`:

```json
{
  "verification": {
    "owner": {
      "email": "synthetic-owner@example.com",
      "emailField": "SETUP_OPERATOR_EMAIL",
      "bindings": {
        "RER_MANAGEMENT_ORIGIN": "issuer",
        "RER_INSTALLATION_ID": "installationId"
      },
      "initializer": "tests/initialize-agent-owner.mjs"
    }
  }
}
```

For seeds without agent tools, this may be the entire file: its only top-level
key must be `verification`, whose value is an object. No schema or version
metadata is required. `rer verify` then reports
`Agent door conformance: undeclared (verification-only agent-surface.json)` and
returns `{declared:false}` for the agent-door step. Adding any other top-level
key retains full agent validation and conformance. The size runner still reads
`verification.owner` and `verification.publicHosts`; offline `rer check` still
validates a present file as a full agent declaration.

For a native setup-token binding, set `verification.owner.tokenField` to its
environment binding name, for example `H2H_SETUP_TOKEN`.

All keys are optional. Email defaults to `synthetic-base-1@example.com`;

All four keys are optional. Email defaults to `synthetic-base-1@example.com`;
the manifest's email and token fields are always bound too. The initializer is
a contained seed module default-exporting an async function receiving
`{request, origin, email, sub, displayName, token, claim, returnTo}`. `claim` is
`{mode, path, token}` with the signed credential when signed mode is declared;
`token` is the private per-run setup token. Use `request(absoluteURL, init)` to
drive the seed's real project/password, owner and member-linking lifecycle.
It permits the fresh hosted origin and explicitly declared public hosts below. Return the native final 303 `Response`
with its session cookies; then the runner posts the signed Business settings
document and runs the journey. Never create an owner with direct SQL, substitute
an auth adapter, or add a verification-only production route. Initializer code
runs as trusted test tooling in Node; it must use the supplied request function
and must not contact providers or read real credentials.

`bindings` maps native environment binding names to the verifier's per-run
values: `issuer` (the issuer origin), `installationId`, `appOrigin`, `publicKeys`
(the JSON public key ring), `email`, `sub` (the owner's Business person id),
`token` (the setup token), or `sessionSecret` (a fresh session signing secret).
Only named native bindings are added, for that disposable runtime only; existing
Base verifier bindings and manifest email/token fields remain available. Nothing
is written to the seed's environment files. Tokens and sessions are never printed.
These aliases configure the seed's existing admission and do not bypass signed
claim verification. For a signed seed needing just its native issuer and
installation names, declare the two `bindings` above without an initializer.

A binding needing native JSON or PEM can instead name a contained test generator:

```json
{"bindings":{"GITHUB_CONNECTION":{"module":"tests/github-binding.mjs"}}}
```

The module default-exports an async function receiving the same per-run values
listed above. Return one nonempty string, at most 64 KiB. For Spool's native
GitHub App connection, generate a fresh RSA key with Node crypto and return
`JSON.stringify({appId:'42',installationId:'7',privateKey})`, where `privateKey`
is its real PKCS8 PEM export. These numeric GitHub identifiers are distinct from
the verifier's installation UUID. The native GitHub parser, key import and App
JWT signing still run. Generators execute once per named binding per run, before
owner bootstrap, and configure only the disposable Worker. Keep them outside
production imports, never read real credentials, and never print or persist their
output. Invalid output, escaping paths and generator exceptions fail with a
fixed diagnostic. Signed owner claim verification remains required.

## Verification RPC provider edges

For a production service binding such as `PENNY_EGRESS.send`, declare:

```json
{"verification":{"rpc":{"PENNY_EGRESS":{"module":"tests/egress-rpc.mjs","entrypoint":"Egress"}}}}
```

The binding must already appear in the built Worker's `services` declaration.
Its contained `.mjs` or `.js` module exports the named class extending
`WorkerEntrypoint` from `cloudflare:workers`. Implement only the provider's real
RPC interface in that test edge. The application's native adapters, authority,
privacy, signatures, receipts and persistence still execute. Each declared edge
runs in a separate Worker in the disposable runtime, without application
bindings, Node compatibility or outbound network access; undeclared network
requests return 502. Relative helper imports are snapshotted and contained,
including symlink targets. Only `cloudflare:workers` is allowed as a runtime
builtin. This is test tooling and is never added to the production build.

## Verification provider edges

`agent-surface.json.verification.network` declares an optional test-only edge:

```json
{
  "module": "tests/provider-edge.mjs",
  "origins": ["https://api.openai.com", "https://receiver.example.invalid"]
}
```

The contained ES module default-exports `{async fetch(request) { ... }}`.
It receives the full Web `Request`: method, exact URL, headers and raw body,
and returns a Web `Response`, including JSON or a streaming body. Relative
helper imports are supported. Run the seed's own signature/payload validation
and return realistic provider receipts here; keep native preparation, permission
checks, state commits and receipt validation in the application.
The module runs in an isolated workerd with no application bindings, Node
capabilities or network access. Its own `fetch` requests are denied, including
requests to declared origins. Only declared exact origins reach the module;
other outbound effects receive HTTP 502. Built-in Resend, SendGrid and Cloudflare
mail adapters remain available by default. Never place production credentials
in this declaration or ship the test adapter as application authority.

## Base source from an archive

A plain directory export can supply the source without a Base Git checkout:

```sh
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs record-base src/base/modules/agent-door modules/agent-door --base-archive /absolute/base-export --ref FULL_BASE_COMMIT
rer refresh-base --base-archive /absolute/base-export --ref FULL_BASE_COMMIT
```

Use the full 40-character commit SHA from the authenticated archive acquisition.
The directory must preserve Base's paths and executable modes. It is the source
at that declared SHA; the CLI cannot authenticate an archive's commit without
Git history. Copy mapping and byte digests follow the same rules as a checkout.
History-dependent refresh operations require the historical source evidence
described in the [authoring guide](../../edition-authoring/README.md); they fail
closed when that evidence is absent.

## Interim policy boundaries

Do not register provider `cost`: construction refuses it until spend reservations
are enforced. Standalone `spend.caps` cannot be saved. A paired Business document
can contain caps but state and the page plainly report that they are not enforced.
Only seed-scoped `max_per_day` rules can be adopted from Business; company-wide
reservation requires a future Business door. Business `person:` references must
map to active local people at adoption. Business role references use the mapping,
so promoting a seed admin does not confer Business approval authority.

Business can revoke agents or consents in the signed envelope's optional
`revoked` lists. Tokens require `consent`. Affected pending Business approvals close and
execution rechecks revocation. Retain both these lists and historical attribution.
The verifier renews before requests when less than 60 seconds remain, with the same 300-second lifetime.
An equal-sequence refresh may change only `iat`/`exp`; all authority and the exact revision signature stay unchanged.

## Confirming a Business withdrawal

Keep the access-revocation and saved-authority migrations, including the Stop
trigger for operator auth. Update `index.ts`, `person-doors.ts`, `policy-store.ts`,
`policy-event.ts` and `policy-head.ts` together. No new DDL. Require the original
trusted origin on the Worker request. This receiver supports catalogue /1.
Issue times can lead the receiver by up to 30 seconds. Expiry must be after
issue, at most 900 seconds later, and still live at installation.

Before upgrading, compare the installed lists with the issuer’s records.
Older receivers allowed a higher sequence to drop exclusions. This receiver
retains every exclusion present at upgrade and cannot recover deleted entries.
Issuers that clear lists on Resume, reuse withdrawn consent IDs or omit prior
exclusions on Stop will receive 409. Keep those installations paused until
the writer can preserve the full lists. Check the first Business binding
against the intended installation independently.

1. Send the complete signed head to `POST /api/rer/agent-policy`. Keep both
   arrays after the first exclusion. A higher sequence can cover several
   changes. A lower sequence, repeated or older issue time at the same
   sequence, authority conflict, removed exclusion or concurrent change to
   the inspected envelope returns 409. Never increment a sequence to repair
   a conflict. A missing required saved-work trigger blocks adoption.
2. Require the closed 200 answer and exactly one `Rer-Adopted-Policy-Sha256`.
   Compare 64 lowercase hex digits of SHA-256 over UTF-8 of the compact JWS
   string, dots and signature included, with no JSON framing. The receiver
   writes the claims and local `receipt_sha256` together in
   `agent_door_state.envelope`. This reserved key is forbidden in signed
   input. The adoption event and withdrawal of affected approvals share the
   D1 transaction. The event callback runs after commit. A lost reply or
   callback failure may hide success.
3. From the installation owner's active native session, GET
   `/agents/api/policy/head` without Authorization. Keep the no-store result
   private. Before adoption `head` is null. Otherwise compare these fields
   with the authorized issuer snapshot, including when paused or expired.

| Field in `head` | Comparison |
| --- | --- |
| `v`, `catalogue`, `seq`, `revision`, `paused`, `iat`, `exp` | Exact signed fields. Times are Unix seconds. Check local pause and native Stop separately. |
| `policy_sha256` | The compact JWS digest, null on a pre-upgrade row until a successful delivery. Each renewal has its own digest. |
| `claims_sha256`, `document_sha256` | Hash the full signed payload and its document separately with Base canonical JSON. Absent policy has a null document digest. |
| `revision_signature_sha256` | Hash the exact inner compact signature string, or null for no signature. |
| `binding_sha256` | Hash canonical JSON of `[iss,aud,sub,business]`. Here `sub` is the installation. |
| `revoked_sha256` | Null for omitted lists. Otherwise compare both ordered arrays, including empty ones. For each ID hash canonical JSON of `[iss,aud,sub,business,kind,id]`, where kind is exactly `agents` or `consents`. |

Use `canonical` in `policy/document.ts` and UTF-8 SHA-256 throughout. An owner
can match a known ID from the issuance record without returning raw IDs, the
document or either JWS. Fingerprints permit guessing predictable IDs. Do not
log or publish them. Unknown entries require private reconciliation with the
owner. Only the current head is retained here. Preserve issuer evidence.

Quiesce all writers before changing authority or undoing code. Close admission
and drain or reconcile outstanding decisions and effects. Keep the database
including the latest envelope, triggers, denials, tombstones and audit. Older
code may reject renewals with receiver metadata and permit a destructive
replacement. Keep delivery closed until compatible enforcement is restored.
A receipt establishes one local adoption. Signers still need exclusive write
authority or a signed exact predecessor checked in the same transaction.
Delivered policy alone cannot establish uninterrupted enforcement, retirement
of a token, cancellation of a remote effect or completion of a drain.

## Event visibility and native revisions

Retained event replay, listing and subscription delivery re-read each event's
current native resource with `ResourceDefinition.read`. A sponsor, actor or
Business role cannot override that reader's refusal or null result. Readers
must authorize on every call, including after grants narrow. Unknown resources
and refused reads produce no event or notification. Base approval resources use
their current approval reader rules.

One `events.list` call spends a bounded number of D1 statements on these reads
and leaves room in the request for the door's own admission and audit, so it
can return fewer events than `limit`, or none. Its `cursor` marks the last
event whose visibility it decided: that event's id when it was shown, else an
opaque `checkpoint:` position in the log, never a hidden event's id, since a
seed may key events by their record. The caller passes it as `after` and reads
on until a call returns no events and the same cursor. A cursor that moves
without events shows only that the log moved on, never which record, type or
content it passed.

Tool names use `<seed>.<segment>(.<segment>)*`: each segment is lowercase
`[a-z][a-z0-9_]*`. The existing seed-id grammar allows hyphens in the seed
prefix. Names have at most 128 ASCII characters, within MCP's allowed character
set. Duplicate, foreign-seed and malformed names fail the existing
`BASE-AGENT-013.surface.<name>.name` declaration check and runtime registration.

Native `revision(args,ctx)` returns an opaque string or number, or null when no
record exists. Declare `revisionType: 'string'` for UUIDs or other string tokens,
`'number'` for numeric tokens, or retain the default `'integer'`. The generated
`expected_revision` input schema uses that type. Tokens are compared strictly
and saved unchanged with pending approvals. A stale initial token returns
`revision_conflict`; a token changed before approved execution also returns
`revision_conflict` without running the tool. Native services
still own atomic revision checks at their effect boundary.

## Checking existing MCP inventories

### Existing unprefixed names

For an existing endpoint with bare wire names, put an exact list in the
top-level `legacyToolNames` field of `agent-surface.json`. Keep `tools[].name`,
journey steps, witnesses and every other reference identical to the wire.
For example, a catalogue might already expose these two names.

```json
{ "legacyToolNames": ["read_catalogue", "search_items"] }
```

Keep namespaced tools under the normal namespace rule. Each exception
must occur exactly once in the list and once in `tools`, and must match
`[a-z][a-z0-9_]{0,127}`. Review this fixed list separately from the inventory
so new names still need the seed prefix. The exception is for static validation
of an existing wire contract only. Native Agent Door registration and policy
checks retain their namespace rules. Continue comparing the actual listings
under each grant, including partial grants for tools requiring multiple scopes.
A passing declaration alone says nothing about runtime support for Base policy.

### Separate discovery sessions

Use `checkToolDiscovery` in a disposable seed test after preparing native state.
Declare role names as keys of `discovery.roles` and give every tool a nonempty
`visibleTo` array of distinct role names. These are alternatives. For example,
`"visibleTo": ["sales", "finance"]` means either role should see that tool
under the tested policy and scopes. Include shared roles explicitly.

After native setup, bind one RPC to each synthetic sponsor. Request the
primary scopes for tools visible to that person. For example

```js
import assert from 'node:assert/strict'
import { checkToolDiscovery } from '@runeditrun/rer/internal/modules/agent-door/conformance/index.mjs'

async function checkInventory({ surface, owner, sales, finance }) {
  const report = await checkToolDiscovery(surface, [
    { label: 'owner', roles: ['owner', 'sponsor'], rpc: owner },
    { label: 'seller', roles: ['sales', 'sponsor'], rpc: sales },
    { label: 'buyer', roles: ['finance', 'sponsor'], rpc: finance },
  ])
  assert.deepEqual(report.points.filter(point => !point.ok), [])
}
```

Use a Base checkout or package containing this helper. In the seed test,
call `await checkInventory(context)` once all three sessions are ready.
Supply at least two distinct sessions with unique labels. Each
`rpc(method, params)` returns the MCP result object and should throw on
failure. The checker only calls `tools/list` with empty parameters, twice
per session. It checks sorted names, schema presence, annotations, declared
metadata, repeatability and private caching. It compares shared tool
definitions across sessions and the union of observed names against the
full declaration. A tool visible to the wrong session fails even when the
union is complete.

The seed harness must establish the identities, scopes and role bindings
independently of the listings. Never combine credentials or infer roles from
the response. Keep separate tests for narrower grants, admin pairs, revocation
and calls. The result covers discovery for the supplied sessions only.
For execution, see [Run one job across signed sponsors](#run-one-job-across-signed-sponsors).
Live issuance for each role needs separate evidence.

## MCP version compatibility

The negotiated versions are `2026-07-28`, `2025-11-25` and `2025-06-18`. All
initialize and list the same registry; unsupported negotiation returns
`UnsupportedProtocolVersion` (-32022), with a plain-language message and the
supported versions in error data. Authenticate initialize and later calls with
a bearer token; a 401 resource-metadata challenge precedes protocol validation.
Initialize accepts its body version without transport headers; subsequent
stateless calls without the version header use `2025-06-18`. June and November
use the legacy `approval_required` result rather than modern `input_required`.
March `2025-03-26` is deliberately not
advertised: its Streamable HTTP transport permits batched requests, which this
door's single-message parser rejects, and its pre-June schema lacks structured
results, output schemas, resource links and elicitation. March also predates the
protocol-version HTTP header and modern method/name metadata. Supporting it
would require a batch dispatcher and a separate legacy result/approval shape,
not merely adding a version string. Seed contracts should use a supported
version until that transport work is implemented.

## Captured native email in verification

The owner initializer and optional `verification.journey` test module receive
`mail.read({limit, maxAgeMs, after})`. This reads only accepted Resend, SendGrid
or Cloudflare sending submissions for this run's configured synthetic owner
mailbox. Results contain `{id, at, subject, text, html}`; provider headers,
credentials and other recipients are never returned. Defaults are ten messages
and five minutes. Hard limits are twenty retained/read messages, 64 KiB per
submission and five minutes of age. `after` is an optional millisecond timestamp.
Capture exists only in verifier memory and is cleared when the run closes.
There is no HTTP outbox, application binding or production reader.

Each additional `verification.sponsors` initializer receives the same `mail.read`
interface and limits, scoped only to its own declared synthetic email. Capture
starts before Business roster delivery so the initializer can consume its native
invitation. It cannot select or read the owner's or another principal's mailbox.
The owner and journey readers retain their owner-mailbox scope.

Drive the native email request through `request`, read the captured code or
link, and submit it to the seed's real confirmation handler. Preserve native
one-use, expiry, session and step-up checks. Never print the message or proof.
Return the final native 303 response with its confirmed session cookie from the
initializer. The reference verifier fixture uses the real operator-auth email
lifecycle and production mail sender, with only the paid sending edge replaced.

`verification.journey: "tests/native-agent-journey.mjs"` optionally names a
contained module default-exporting an async function. It receives
`{request, origin, email, cookie, mail, fixtures, tool}` after the standard
policy/authentication phases and before the final audit. `tool(name,args)` uses
the run's real agent credential and records calls for that audit; no signer or
credential is passed to the module. The standard phases still run, and a failed
native journey fails verification. Errors are redacted to a fixed diagnostic.
Keep these modules in test tooling outside the production dependency graph.

For a seed with another public hostname, declare its deployment variable in
`agent-surface.json`, for example:

```json
{"verification":{"publicHosts":["STATUS_HOST"]}}
```

The deployment declaration selected by the command adapter must contain that
variable in `vars`, for example `"STATUS_HOST":"status.rer-hosted-check.invalid"`.
Each value must be a canonical lowercase hostname without a scheme, port, path
or wildcard. Duplicate variable names and missing or malformed values refuse
before installation. Hosts are admitted only by this explicit list; other
deployment variables do not grant admission. With no list, only the original
host is admitted. The supplied `request` keeps the admitted HTTPS URL and Host
when forwarding to the same disposable production Worker. It never contacts
the public network or grants the host access to the outbound provider adapter.

The same journey module may export async `beforeStep` and `afterStep` functions.
They run around each completed mandatory journey step in both `autonomous` and
`held` phases, and around autonomous preparation in `blocked:<class>` phases.
Along with the usual native context they receive
`{phase,step,args,outputs,tool}`; `afterStep` also receives the completed
`structuredContent` as `result`. These are detached copies. `beforeStep` runs
before the effect/approval witnesses; `afterStep` runs after output, resources,
narrowing, injection and replay checks. Use the native HTTP/person door to
record repository consent or prepare queued work between dependent steps.
Hooks cannot skip mandatory steps or alter the runner's arguments and outputs.
Failed hooks fail the current phase with the same redacted diagnostic. A step
that fails or yields no structured output does not receive `afterStep`.

## Disposable native preparation

Phase fixtures and native `beforeStep`/`afterStep` hooks receive
`database(binding)`, `now` (verifier Unix milliseconds),
`scheduled({scheduledTime})`, and `queues.hold()`/`queues.release()`.
The database supports SELECT and single native-table UPDATE, INSERT INTO and
DELETE FROM statements through `prepare(sql).bind(...).run()/all()/first()`.
Create real records through the app's doors; use writes only to age their
native history. For example, after obtaining `db` and a real delivery ID:

```js
await db.prepare('UPDATE native_deliveries SET completed_at=? WHERE id=?').bind(now - 7_200_000, deliveryId).run();
await scheduled({ scheduledTime: now });
```

`scheduled` runs the app Worker's own scheduled handler and waits for its
work, without overriding its runtime clock. A queue hold delays entry into
the app's real queue handler; release it in `afterStep` after native approval
and the tested dispatch. Phase preparation releases any preceding hold;
installation disposal also releases waiting deliveries. This allows a due
approved step without rewriting approved content or approval evidence.

To exercise a native failed-producer path, call `await queues.fail('JOBS')` before
dispatch, then `await queues.restore('JOBS')` to clear it. Both `send` and
`sendBatch` reject before any message reaches the real queue. The name must
be a producer binding declared in the built Wrangler configuration; undeclared
bindings are refused, and other bindings keep working. `await queues.restore()`
clears all producer faults. Phase fixture preparation also clears previous
faults. Consumer `hold()`/`release()` remain independent: a hold delays
consumption while normal producer sends still succeed. Fault controls exist
only in this disposable harness and never modify the production build.

Every write uses a disposable D1 transaction guarded against INSERT, UPDATE
and DELETE on **all** `agent_door_*` tables, including native triggers and
cascades. Schema, transaction and multiple statements are refused. Refusals
fail the phase with `agent_fixtures_database_unavailable`; values, records
and SQL are never included in diagnostics. Each policy phase prepares fresh
values. These powers exist only in conformance tooling; the owner initializer
retains its SELECT-only handle, and production, `rer dev` and `rer demo` do
not receive them. `timedLifecycle` and `queuedLifecycle` remain **unscoped**
capability names; this preparation boundary does not add lifecycle coverage.

## Isolated declared native history

A seed that needs pre-service history may separately declare a test-only
`verification.history` module. It runs just before the named mandatory journey
steps, under both `autonomous` and `held`, before native hooks and effect witnesses:

```json
{"verification":{"history":{
  "module":"tests/history.mjs",
  "steps":["learning"],
  "statements":{"observation":{
    "binding":"DB",
    "sql":"INSERT INTO native_history(id,observed_at,value) VALUES (?,?,?)"
  }}
}}}
```

The Worker-compatible module default-exports `{async fetch(request) {...}}`.
Its JSON request contains detached `{phase,step,args,outputs,now}`; it receives
no cookies, credentials, database client or application bindings. For example:

```js
export default { async fetch(request) {
 const { phase, now } = await request.json();
 return Response.json([{statement:'observation',
  values:[phase, now - 7 * 86_400_000, 12]}]);
} };
```

Use the seed's native calculation code to construct genuine dated source rows,
including the native forecast's pre-service timestamps, inputs and digest.
Do not invent protocol receipts or successful proposal results. Declare steps
before their history-dependent reads so the normal native digest, proposal,
authority, policy and audit paths still run. The verifier never changes time.
The seed's regular phase/step hooks may use the native person door to decide a
previous round's open proposal; history tooling has no HTTP/person authority.

Only `checkAgentDoor` (used by `rer verify` and focused conformance) starts this
module. Like the network edge it runs in isolated workerd: contained `.mjs`/`.js`
relative helpers, no Node imports, filesystem, application bindings or external
network. The entry must live under `tests/`. Production commands (`build`, `dev`,
`preview`, `deploy`) and conformance refuse runtime imports of its test modules
from production source, including literal re-exports, TS path aliases, symlinks and literal Worker URL dependencies.
Keep computed imports and custom loaders out of the production dependency graph.
Shared native calculation helpers may still be used by production.

Output is an array of `{statement,values}`, at most 1,000 rows / 2 MiB per call.
Statements are named in the declaration, never supplied by module output. The
only allowed SQL is `INSERT INTO table(columns) VALUES (...)`, with positional
`?` parameters or fixed simple string/integer literals. No UPDATE, DELETE,
upsert, query, expression, schema qualifier, comment or DDL is accepted. The
verifier applies them only to declared bindings in its fresh, nonpersistent
Miniflare database; no provider or existing installation database is opened.
`agent_door_*`, `oa_*` and SQLite tables, views, virtual tables and every table
with a trigger are refused, including triggers that could indirectly forge
agent-door evidence. Rows are batched per database. Keep declarations narrow to
native history, never account, session, policy, approval, audit or receipt state.
Invalid declarations, output and writes fail with `agent_history_invalid` and
redact SQL, rows and values. Owner initialization retains its SELECT-only `database(binding)` handle.
Both preparation APIs use the same guarded disposable host writer; the isolated
history declaration retains the stricter insert-only, trigger-free rules above.
No declaration means no fixture Worker, writes or extra conformance points.

## Native clients and fresh phase fixtures

Declare `verification.fixtures: {"module":"tests/agent-phase-fixtures.mjs"}`
when a journey needs a real native API client, an operation receipt, or state
consumed by a previous policy round. Its default async function receives
`{phase, request, origin, email, cookie, mail, fixtures, tool}`. The request
function is restricted to the disposable installation; use the native owner
session to issue clients, then their real credentials to create native records
and retained operation receipts. No signer or production fixture route is supplied; native writes use the
guarded disposable preparation boundary above.

Return `{values, clients, sponsors}` (each member is optional). `values` is an object of named phase-local JSON
values. `clients` maps names to `{token, clientId, agent:{id,name,specialist}}`
returned by the native credential lifecycle. The specialist must match the
surface. Credentials and identities must belong to the signed-in owner and
retain their actual native scope checks. Generate secret-shaped values at
runtime and never log them.

During `negative`, optionally return
`sponsors: {inactive: {sub, email}, excluded: {sub, email}}`. Either kind may be
omitted. These are Business subjects and their native email addresses, prepared
through the seed's own person lifecycle: suspend the inactive person, and keep
the excluded person outside the seed's allow-list. Return only those two identity
fields; no token, signing key or token minter is passed to the fixture. Sponsor
handles are replaced on every preparation, just like values and clients.

If the Business subject must be registered before preparation, add that person
to `verification.sponsors` with `negativeOnly: true` and its normal native
initializer. The initializer receives the verifier-assigned `sub` and can retain
`{sub,email}` for the phase fixture. These additional persons complete the same
native bootstrap and Business binding, but do not run the successful
cross-sponsor journey after suspension or exclusion. The first owner cannot be
negative-only. Regular sponsors keep their cross-sponsor checks.

The verifier itself signs otherwise valid access tokens for each declared
person, using an unused agent identity for each probe so an earlier sponsor
binding cannot supply the refusal. It also always probes an unknown subject and the current subject with
a changed email. `BASE-AGENT-004.sponsor.unknown`, `.changed-email`, `.inactive`
and `.excluded` require HTTP 401 or 403 with a typed door error and an unchanged
native witness before and after each call. Undeclared optional states are
reported as undeclared and run no point; they never count as a pass. Diagnostics
name only the state and HTTP status, never fixture values, subjects or emails.

Resolving a Business subject to a native person is only part of admission. The
token's email must also match that person's current native email. A valid
signature and a known subject do not establish that match. An implementation
that accepts the changed-email probe fails this requirement even when its
unknown, inactive and excluded sponsor checks pass.

A journey step can select `client:"local"`; its MCP calls, proof challenges,
approval retries, replay, resource reads and post-write event snapshots then use
that native bearer. Event visibility remains limited to resources readable by
that client's authenticated identity. Steps without a selected client retain
the Business credential path.
Arguments and target IDs can reference prepared values, for example
`{"$fixture":"operation","pointer":"/key"}`. These references require the
fixture module and fail when their value or client is absent. Audit verification
checks each client's own agent, sponsor, client ID and null Business consent;
Business credential and consent negatives still use the Business credential.

For a named write client that must be denied event reads, declare
`"eventWitness": {"type":"record.changed","resourceScope":"records:read"}`
on its journey step. Prepare a fresh record that the step will actually change.
The verifier reads through the Business conformance principal using only
`events:read` and the optional resource read scope. It checks that the write
client gets HTTP 403 for the same method and that a new event names the
declared type, the writer and its sponsor. Both reads participate in ordinary
audit reconciliation. Steps without this declaration keep their caller's
post-write event snapshot.

The initial unanswered-policy round can return only clients: its refusal probes
use unresolved arguments just as they do for `$from` references. Successful
journeys require the real prepared values. Later preparation runs with the
autonomous policy in force, before adopting the policy under test, so native
REST mutations can enter the real agent door to establish receipt custody.
Their audit rows remain available and their client identity is checked. Only
rows created inside preparation are separated from the journey's exact audit
count; every tested call still requires its own matching audit row.

Preparation runs before `initial`, `removed`, `autonomous`, `held`, each
`blocked:<class>`, `paused`, `negative` and `consent` round, before no-effect
witnesses are taken. Optional replay, invocation, webhook and record-security
phases prepare as `replay`, `invocation`, `webhook` and `no-subject`. Every
preparation replaces the prior values and client handles. Create fresh state
through the native doors for each round; do not resurrect erased records or
write application tables directly. Failures remain conformance failures with
redacted diagnostics. Omitting fixture declarations never supplies missing
tool/class coverage, credentials or native state.

## Per-run provider fixture control

The same initializer and native journey receive
`fixtures.set(exactDeclaredOrigin, jsonValue)`. It permits at most 100 updates,
16 KiB of JSON per value and only origins in `verification.network.origins`.
Read challenges or other values through native HTTP or declared tools first,
then set the isolated edge's response fixture. No production state accessor,
route, credential or authorization bypass is supplied by the verifier.

The network module's default `fetch(request, {fixture})` receives the most
recent value for that request's declared origin, or null. The request retains
its original method, URL, headers and body. A private loopback transport carries
the fixture and strips its carrier headers before invoking the adapter; app
headers cannot override it. Fixture controls are host functions, never served
routes. Values are isolated to the run and cleared on close. Undeclared origins
still receive 502, and the adapter's own outbound fetch remains denied. Keep
native DNS/challenge, signature and receipt validation inside the application.

## Copy source without Base's upstream tests

Copy runtime source and declarations with the authoring export's `testSource`
filter (`composition/git-source.mjs`), then `record-base` the files actually
copied and `rer refresh-base` the exact selected revision. Do not bulk-copy the
upstream `tests/`, fixtures or test typings into a seed's application source.
Refresh preserves deliberately omitted upstream tests; the record's
`notCopied` result makes those omissions inspectable. Existing intentional test
copies remain their owner's choice and are not silently removed.

The door's operator-people adapter also needs [operator-auth](../operator-auth/); Business
settings needs the [foundation runtime](../../foundation/runtime/). Copy/record those dependencies at their
corresponding relative paths or retain the seed's supported native adapters.
The fresh-copy journey records and refreshes door, settings and prerequisites
through the exported authoring CLI, then typechecks the entire copy under strict
TypeScript without excluding any copied files.

## Current admission on replay

Idempotency keys retain outcomes, not authority. Every retry rechecks the current
credential, sponsor, agent and consent revocation, scope, pause and policy before
returning saved content. Read-only retries re-run native target, classification
and visibility checks. A completed mutation instead uses its retained native
target and effect facts: deletion, a consumed schedule/draft, changed risk or a
restore/grant/role that is now a no-op must not rerun preparation callbacks. A refusal has its own
audit row and never includes the saved result. A new approval or review
requirement returns `approval_required` or `review_required`; an old approval
cannot authorize a newer policy revision. Accepted mutation replay does not
execute or count the native effect again. Record revision preconditions guard first
execution; they do not reject a successful replay merely because that execution
advanced the record revision. Changing `expected_revision` changes the request
and still returns `idempotency_conflict`. Pending, rejected and refused outcomes
never become completed receipts, and approval execution still rechecks the native
revision, exact summary and classification before making its one effect.

### Collecting a receipt at a daily limit

From `rer-v0.2.266`, an agent can retrieve a completed mutation at the daily
limit with the original binding, key and arguments. The policy engine still
adds the recorded effect to today's usage. For this evaluation the door leaves
out the matching execution row before summing, so the effect counts once.
An approval charges its execution ID. A direct mutation charges its own decision
ID. Other operations and sibling continuation items keep their full weight.
The usage ledger stays intact. The replay audit stores the inputs to that
decision, including the other usage and the full effect facts.

Update `audit.ts` and `pipeline.ts` together with the exact rer pin and lock.
In adapted doors, pass replay evidence only after matching the request digest
and obtaining a completed mutation result. Keep native checks for current
access, expiry, erasure and the integrity of any retained result. A reservation,
hold or uncertain execution alone cannot establish completion. Keep ordinary reads,
new calls and approval execution on the ordinary usage path. A changed revision
or unmatched charge gets the ordinary policy check too.

Exercise a full allowance through the built door. Approve once, restart, collect
the same result twice and check that a new request is blocked. Repeat with a
lost acknowledgement if the edition can prove a committed result. Check the
execution link, one native effect, one charge and audit agreement. Try a fresh
read and withdrawn access. To roll back, drain in-flight work and restore the
previous matched runtime and pin on the same store. Keep all claims, usage,
authority and audit data. Earlier versions can refuse collection at the limit.
Never change keys or replay uncertain work to obtain a result.

### Current authority and retained evidence

Known limitation (A1, deferred): an approved native DELETE retried with its
original key can return `not_found` when its classifier reads the deleted target.
The classifier must still enforce current native authority; authority-preserving
replay for deleted targets follows.

On pending or refused calls, MCP tools, resource reads and embedded invocations
return empty class `facts` objects. The class, rule and disposition still explain
the decision. Read the full facts in the authorized approval or audit view.
Approval events carry class names only, including events read from older stores.
Port the display changes and conformance checks together in adapted doors.
Keep report values out of refusal details, messages and policy identifiers.

The response decision and replay audit describe current policy admission against
the recorded effect facts. For approved calls, `_meta["com.runeditrun/receipt"].decision` retains the original
decision, including classes/facts, revision and approval/review disposition;
the existing review metadata retains the original review when present. The native output
retains its consumed version. Conformance checks original class evidence against
that receipt separately from current admission; refresh runtime and conformance
together. Receipt access still requires current scopes (including `currentScopes`
for native grants) and any required native proof. Do not put mutations into a
scope or proof resolver.

Completed read-only approval replays, including aggregate tools, execute the
native read again with the caller's current identity and grants. A Business
read also requires the same consent and all saved scopes, remains limited to
the saved scopes and ends with its original approval deadline or withdrawal. Target and
classification checks alone cannot establish aggregate row visibility. The
response carries only the current native payload, or the native refusal without
saved content; unchanged visible data returns the same result and approval
receipt. The original approval outcome remains recorded, and pending approvals
remain pending. Keep native read implementations free of mutations: once-only
effect replay applies to mutating tools, while read visibility is always current.

### Collecting a fixed approved report

A Business MCP read tool with a native `target` can opt specific arguments
into fixed collection. Give the tool an async `fixedRead(args, ctx)` returning
`{ revision, snapshot }`. Return `null` only for unrelated arguments on a
mixed tool. Refuse missing data or access. Load current native evidence each
time, including after a wait. The revision is a safe integer or nonempty
string. The snapshot is a lowercase SHA-256 hex digest of the entire report
under the reader's current visibility. Keep it private. In `run`, return
`{ result, resources, fixedRead: { revision, snapshot } }` with evidence from
the same native snapshot used to project the page. Keep these reads free of
effects. See [the synthetic report](tests/report.ts).

Bind the dataset, ordering, filters, cutoff, delegation, visibility and all
later detail, even detail that leaves the opening totals unchanged. Include
that commitment in the native page identity checked for continuations. Each
new page must verify its paid root, predecessor, page boundaries and current
authority, day, policy and usage in the seed. The door verifies one approved
execution. During its run and collection, `ctx.approvedReadId` is the execution
that owns usage, while `ctx.operationId` identifies the hold. Two identical
starts have separate executions. Neither ID grants access.

Collect with identical arguments and the original `requestState` beside
`arguments`. The door excludes only that execution from today's prior sum
and tests the full facts under the same rules. It verifies the fresh page,
links and trust flag against the execution before returning them with the
receipt, even with spare capacity. The ledger stays intact. Missing evidence
(including older approvals), a changed result or a new UTC day ends collection.
Discard partials. Before downgrading, drain requests and withdraw outstanding
fixed approvals while isolated. Older workers cannot enforce this contract.

For an explicit current-authority proof, declare
`verification.replayAdmission: {prepare:['create']}`. Preparation names existing
journey steps and must end with an idempotent write. Its public-door phase
proves identical once-only replay, pause and changed-policy refusal, a newly
required approval, current scope and the refused replay's complete audit.

## Initialize each conformance agent

Declare `verification.agent: {"initializer":"tests/initialize-agent.mjs"}` when
native verification or a grant must bind to the conformance agent ID. The
contained module default-exports an async function receiving
`{agentId, request, origin, email, sub, mail, fixtures}`. After owner admission
and fixture setup, it runs exactly once for each chosen agent ID, before that
agent's first phase or MCP request, including each additional sponsor's agent.
`request(absoluteURL, init)` is restricted to the disposable origin and carries
that sponsor's native person session and Origin; use existing person doors to
create the binding. Native writes retain person attribution. No signing key,
token minter or setup token is supplied. Invalid declarations fail with
`agent_initializer_invalid` before installation; an initializer failure stops
the run with `BASE-AGENT-001.agent-initializer` and a fixed private-data-free
diagnostic. Without this declaration the existing flow and audit checks apply.

## Verify multiple sponsors

Keep `verification.owner` for the first owner's existing bindings and lifecycle.
Optionally declare `verification.sponsors` as a nonempty list of principals with
unique stable `label` values and distinct canonical emails:

```json
{
  "sponsors": [
    { "label": "owner" },
    { "label": "member", "email": "synthetic-member@example.com", "role": "member", "initializer": "tests/initialize-member.mjs" }
  ],
  "crossSponsor": {
    "prepare": ["create"],
    "read": { "tool": "example.records.read", "args": { "id": { "$from": "create", "pointer": "/id" } } },
    "change": { "tool": "example.records.update", "args": { "id": { "$from": "create", "pointer": "/id" }, "value": "Edited" } }
  }
}
```

These keys live under `verification`. The first principal inherits `owner` and
runs all existing phases. Each later principal requires its own contained
initializer and receives `{label,email,sub,displayName,claim,owner,request,
origin,database,returnTo,mail,fixtures}`. Its fresh signed claim uses the same disposable
installation ring; `owner` carries the first principal's native session for
normal invitations. A signed Business settings roster binds each subject with
its declared `admin` or `member` role (default `member`). Complete the seed's
native member lifecycle and return its final 303 session response. Never create
accounts or sessions through direct SQL.

`database(binding)` exposes read-only SELECT statements against declared
**disposable verification** D1 databases, for test-owned mailbox or native
installation state. It has no production bindings or served endpoint. All
account creation and record effects still go through production doors. A seed
with another identity lifecycle uses its initializer and supplied signed claim.

`crossSponsor.prepare` names journey steps that create private native records.
The `read` and `change` fixtures use those outputs. Each additional sponsor must
successfully act on its own records, fail to read or change the first sponsor's
records, and fail to read or approve the first sponsor's private approval using
both its session and agent credential. Audits must attribute both principals
correctly. An omitted list or one sponsor runs no extra phase or points.

### Run one job across signed sponsors

For a role-scoped registry, use the same native sponsor initializers as above.
Under `verification`, map the participating labels to expected discovery roles.
For example, a seed with an owner and an invited recipient can declare

```json
{
  "sponsors": [
    { "label": "owner" },
    { "label": "recipient", "email": "recipient@example.test", "initializer": "tests/join.mjs" }
  ],
  "journeyRoles": {
    "owner": ["sponsor", "owner"],
    "recipient": ["sponsor", "invited", "accepted"]
  },
  "journey": "tests/native-journey.mjs"
}
```

Declare each role in `discovery.roles` and each tool's exact `visibleTo`.
Give every journey step a `sponsor`. A step may narrow its expected roles
with `discoveryRoles` while the person's access is changing. For example

```json
[
  { "id": "invite", "sponsor": "owner", "tool": "example.offer.invite",
    "args": { "email": "recipient@example.test" }, "expect": [{ "class": "access" }] },
  { "id": "offer", "sponsor": "recipient", "discoveryRoles": ["sponsor", "invited"],
    "tool": "example.offer.read", "args": { "id": { "$from": "invite", "pointer": "/id" } },
    "expect": [{ "class": "sensitive" }] },
  { "id": "receipt", "sponsor": "recipient", "tool": "example.offer.receipt",
    "args": { "id": { "$from": "offer", "pointer": "/id" } }, "expect": [{ "class": "sensitive" }] }
]
```

The verifier reconciles the signed roster after native confirmation. Each
participant gets a distinct agent, consent and native session. The disposable
issuer requests only primary scopes for tools visible to that participant's
declared roles. Each journey call uses only its tool’s primary scope.
It does not add the installation's other advertised scopes.
Roles never travel as grants. The autonomous run checks the first listing
for each sponsor and role set after `beforeStep`, compares shared metadata,
and requires the complete registry across those authenticated listings.
The application checks actual access on each call. Keep independent checks
for restricted grants, secondary scopes and changes between listings.

Use the recipient's `beforeStep` at `receipt` to load and submit the native
form with the supplied `cookie` through `request`. The active sponsor supplies
`sponsor` (label), `email`, `cookie`, and `tool` to both step hooks. The owner
retains the installation witness, policy, phase setup and final native journey.
The hooks are trusted test code. Only pass deliberately shared fields from
prior outputs. `$from` resolves earlier structured results within the current
phase. `$sponsor` resolves the acting person. Prepare a fresh synthetic job for
each held and blocked run. Never insert an approval, membership or receipt.
A labelled step cannot also select a fixture client. Escalations default to
the owner. Additional nonparticipating sponsors still require `crossSponsor`.
If supplied, that fixture also runs against participating members.

For a native fetch service, `verification.rpc` can map a binding already
declared in the built Worker to `{ "origin": "https://actions.invalid" }`.
The exact origin must be in `verification.network.origins`. Requests only reach
that isolated adapter and receive its current fixture. Other origins are
denied. This test service supplies external inputs only.

This proves the installed door with synthetic issuance. It neither enables
live partner issuance nor adds a multi-sponsor capability to an edition.

## Provision verification webhook secrets

A seed that creates its own random installation HMAC keys can set the
`verification.network.secretSource` field to the path of a test-only module
(for example `tests/read-webhook-secrets.mjs`) alongside its existing network
module and origins. The contained test-only module
exports `async function ({database})`, reads the fresh installation's own state
and returns a nonempty map of uppercase binding names to string values. The
isolated receiver receives that map as `env.secrets` in its `fetch(request,env)`.
It still has no application bindings, Node capabilities or outbound network.
Provisioning occurs after native initialization and Business binding, before
journey effects. Values and accessor failures are never printed. No accessor
is bundled into the app or mounted as a production route.

For callbacks into the seed, also declare:

```json
{ "webhooks": { "module": "tests/inbound-webhook.mjs", "prepare": ["create"] } }
```

This is another key under `verification`. Its contained module default-exports
an async builder receiving `{origin,outputs,secrets}` and returns
`{valid: Request, invalid: Request}`. Sign the seed's exact native payload with
its per-run key and with a wrong key, respectively. Both requests must POST to
the disposable installation origin. The verifier requires a 401 or 403 with no
native change for the invalid signature, then a successful response and a
retained native effect for the valid signature. Native signature validation,
replay checks and state commits remain in the seed.

## Security changes with no authority subject

A security tool changing only a record may explicitly declare `authority:
'none'` instead of an authority callback. Declare the same `inputSchema` and
`effect: {kind:'record', justification:'...specific native record change...'}`
in its runtime definition and `agent-surface.json` tool. Validation requires a
mutating security tool, no access class, a nonempty justification, and a closed
recursive schema containing only typed record inputs. Open or opaque objects,
references and schema composition are refused. Person, user, owner, sponsor,
agent, role, scope, grant, credential, permission, consent and token fields,
including nested and camel-case variants, are refused.

The registry publishes this class and record effect; conformance matches them
to the runtime schema. Normal policy, approval, execution and audit still apply.
Undeclared arguments return `undeclared_arguments`, including on a replay.
Every success, pending execution and refusal records `authority: 'none'` in its
audit row. The extra conformance phase probes widening arguments, unchanged
native state, audit attribution and a rejected authority-bearing declaration.
A tool that can change someone's authority retains its callback and
`self_escalation` fixture. Narrowing callbacks continue returning
`{subject, widens:false}`; this record class does not replace narrowing checks.
## Native independent reviewers in verification

An owner initializer that needs a second person during fixture preparation can
declare that person's native lifecycle separately:

```json
{
  "verification": {
    "owner": { "initializer": "tests/initialize-owner.mjs" },
    "reviewers": [
      { "label": "quality", "email": "synthetic-quality@example.invalid", "initializer": "tests/initialize-reviewer.mjs" }
    ]
  }
}
```

The owner initializer receives `reviewers.initialize(label, {cookie})`. Pass its
real native owner session. The declared reviewer initializer receives
`{request, origin, label, email, owner: {email,cookie}, returnTo, mail}`. Use the
same-origin `request` to invite the reviewer, consume their invitation through
the native confirmation handler, and return its final 200 or 303 `Response` with the
reviewer's session cookie. A native JSON 200 response is accepted alongside a
303 redirect; other statuses, followed redirects, absent cookies and the owner's
cookie refuse the lifecycle. The response body grants no authority. `initialize` returns `{email,cookie}` to the owner
initializer, which then performs the native independent review. No agent token,
signer, database writer or production test route is supplied. Native roles,
independence, expiry, one-use proofs and step-up checks remain authoritative.
This test session grants no authority to a queued agent job.

`mail.read({limit, maxAgeMs, after})` returns only this declared reviewer's
accepted Resend, SendGrid or Cloudflare mail submissions as
`{id,at,subject,text,html}`. The provider edge remains isolated. Rejected or
oversized submissions and undeclared recipients are unavailable. Capture is
limited to twenty messages, 64 KiB per submission and five minutes of age;
defaults are ten messages and five minutes. No headers or provider credentials
are exposed. Each initializer runs at most once, there are at most eight unique
reviewers distinct from the owner, and capture is destroyed when verification
closes. The harness requires every declared reviewer lifecycle to complete;
its fixed failure diagnostic never prints mail, proofs or initializer errors.
Keep lifecycle modules in test tooling outside the production graph.

This hook is already available in 0.2.86. To use the admitted second person for
an agent-door approval, require `person:<reviewer's Business person id>` in the
signed policy and submit the exact approval revision and summary hash with that
person's confirmed native session. The signed roster must bind that person to
the native account before admission; it deliberately refuses to adopt an
unrelated existing account. The sponsor cannot satisfy this named reference,
even when the sponsor has an owner or editor role. `sponsor` and broad role
references express different policies and do not guarantee independence.
The door records the approver's native id and name in the approval, supplies it
in `ctx.approvers`, and retains the approver id separately from the sponsor in
the execution audit. Completing the mail lifecycle never grants the sponsor
that person's authority.

## Client custody boundary

The door retains idempotent outcomes, pending approval arguments, review
summaries, trace text, audit and events. Native client erasure must account for
these stores; a native record deletion alone cannot remove retained content or
prevent replay. Use the native subject map and erasure transaction adapter below; each seed still owns its subject selection, native holds and public-door proof.
Keep a native custody exception closed when these stores contain client data.
An adoption must establish the native mapping from retained artifacts to
clients, the permitted redaction of retained decision evidence, and the atomic
fence against pending execution and concurrent capture before enabling it.
The existing evidence-retention requirement still applies.

## Resolve native targets for audit and approval

A record tool declares `target(args, ctx)` alongside `classify`, `summary` and
`revision`. Return `{ kind: 'invoice', id: nativeRecord.id }`, or `null` if the
call has no native record target. Resolve through the native service; arguments
and returned resource links do not establish identity. The resolver receives the
current sponsor, agent/client and narrowed scopes. It must enforce native
visibility and return only audit-safe, policy-redacted identifiers. Do not put
credentials, private record content or unauthorized existence signals in them.
The door validates an exact nonempty string `kind`/`id` pair and refuses malformed
answers as `target_invalid`; a resolver is attribution, never an authorization
grant. Keep native access checks inside classification and execution too.

Tool audit rows store that pair in `resource`; undeclared or absent targets stay
`null`. Resource reads retain their requested URI in `resource`. Pending approval
summaries also contain the server-resolved pair as `summary.nativeTarget`, bound
to `summary_sha256`. Approval execution resolves again under the current native
principal; a changed target refuses `approval_evidence_changed` before effects.
Read-only record tools may declare the same resolver.

A journey step may declare `target: {kind, id}` to check the native identity in
its audit, pending summary and execution audit. The `id` may use a prior-result
`$from` reference. Supply the expected redacted native identity independently of
the proposed arguments; a wrong pair must fail conformance.

## Keep refusal attribution and classification

For schema-valid, resolvable calls, policy-unset, unavailable and paused refusals
retain the native target and computed classes/facts. Their rules use a null rule
id and the stopping disposition (`unset`, `unavailable` or `paused`): no policy
rule authorized an effect. Classification and target hooks are read-only and
must work without an adopted policy. If native authorization or missing state
causes a `ToolRefusal`, the audit retains `classification_refusal` with that
code, without inventing facts or bypassing the policy refusal. Invalid arguments
and principals lacking the tool scope do not resolve native targets.

## Return resource refusal machine codes

Every resource refusal carries its named code in JSON-RPC `error.data.code`,
including `resource_unavailable`, `tool_not_found`, `insufficient_scope`, policy
refusals and `approval_required`. Missing and hidden native records both return
`resource_unavailable` with no content or distinct existence signal. The code is
the same one produced by the tool pipeline; no seed response hook is needed.

## Declare sponsor escalation per native surface

An access/security surface tool may declare `sponsorEscalation: false` only when
its native authority resolver cannot widen the admitted sponsor. Examples are
record visibility changes with no standing authority subject, and admin-only
teammate edits whose sponsor already has full native authority. This declaration
replaces only an inapplicable sponsor-escalation fixture. Every declared class
still needs ordinary journey coverage, including real native widening/narrowing
changes where supported, with policy, approval, audit and native guards intact.
A missing or true declaration still requires the escalation fixture. It never
disables the runtime's self-widening refusal. Checked `widens: false` tools still
need their narrowing schema and grant-subset witness; this flag cannot waive
those checks. Owner-to-admin is a native demotion, never a widening operation.

## Runtime audit rows beyond harness calls

Conformance records approval executions that return either `executed` or
`refused`, checking their own audit link, approval id, outcome and code. An
honestly refused execution does not satisfy its journey's completion or receipt
checks. Native continuations are checked separately from ordered harness calls:
an `embedded` row must carry a nonempty `continuation_item_id` and the
`operation_id` of an earlier harness row with the same agent, sponsor, consent
and client. It must retain a recorded policy decision, matching rules, a `done`,
linked `replayed` or coded `refused` outcome, and zero `differs_from_policy`.
A completed replay must link an earlier completed original with the same agent,
sponsor, consent, client, operation, tool, native item, public key, classes/facts
and target. Its current policy is checked independently; it records no new
resource-effect list or count. Erased evidence still requires the verifier's
pre-erasure snapshot; a tombstone alone cannot establish a replay link. Other extra rows
still fail the audit count; a continuation marker alone cannot hide one.
Harness rows match their recorded decision identities in native order, so an
unexpected row remains a distinct failure without shifting later comparisons.

## Contract clauses

[`CLAUSES.md`](CLAUSES.md) is the single canonical source for
`BASE-AGENT-001` through `BASE-AGENT-013`: transport, tools, resources,
identity, authority, classes, policy, attribution, audit, events, limits and
Pause, idempotency, and the manifest and conformance journey. Its requirement
text and numbered acceptance points preserve the shared duties previously
printed in `export/BASELINE.md`. Copying a duty never proves its implementation.
The baseline keeps the implementation coverage and outstanding gaps separately.

The static surface validator checks every clause ID named by tools and
`notTools` against the seed contract. The built-in `events.list` tool cites
`BASE-AGENT-010`; conformance point prefixes cover all thirteen shared duties.
There is no fixed shared set of `AGENT-*` or `SURFACE-*` IDs: those remain the
seed's own specialist jobs and deltas. The sync never creates or changes them.

A directory copy of `modules/agent-door/` delivers `CLAUSES.md` automatically
through the existing `record-base` and `refresh-base` workflow above, including
its digest in `base-copies.json`. If the edition instead records individual
module files, copy and record this additional file from the same immutable
commit (replace the destination with the edition's actual module path):

```sh
git -C /absolute/base-checkout archive FULL_BASE_COMMIT modules/agent-door/CLAUSES.md | tar -x -C src/base
node node_modules/@runeditrun/rer/edition-authoring/cli.mjs record-base src/base/modules/agent-door/CLAUSES.md modules/agent-door/CLAUSES.md FULL_BASE_COMMIT --base /absolute/base-checkout
```

Do not add a singleton record under an existing directory record. The CLI also
ships this canonical file in its portable source inventory for editions that
have not copied the runtime yet. When a module copy is recorded, the command
uses that copy and verifies its recorded digest. An older runtime record
without the clause file uses the CLI-delivered source, so a contract sync does
not require moving the runtime ahead of its own adoption work. The CLI and runtime remain separate pins.

From the runnable seed root, using a CLI containing this command:

```sh
rer door clauses --check
rer door clauses --write
rer door clauses --check
```

If the seed's pinned CLI predates the command, use the selected Base checkout
directly, without changing that pin or the runtime copy:

```sh
node /absolute/base-checkout/bin/rer.mjs door clauses --write --cwd /absolute/seed
node /absolute/base-checkout/bin/rer.mjs door clauses --check --cwd /absolute/seed
```

`--cwd DIR` selects a different seed root. `--check` is read-only, exits 1 and
names every missing or stale shared clause, and checks the generated documents
when all clauses are current. `--write` inserts missing clauses in
`### Agent surface (Base-delivered)` under Target clauses, before the seed's
last `### Agent surface` area, and updates existing shared definitions in place.
Writing requires a `## Shared duties (Base)` table with a `Base duty` column.
Duties listed in that column are inherited and skipped, so listing all thirteen
leaves the contract byte-identical. An unlisted duty is still synchronized as a
clause. A missing table refuses before any files or generated views are written.
The read-only `--check` continues to inspect clause definitions, including for
duties listed in the table.
It preserves all other contract bytes except the generator-owned summary rows.
Existing shared Status, Evidence and Gap cells stay verbatim; canonical title
updates change only the Title cell. New clauses have status `missing`, with a
gap requiring judgment through this seed's own doors. The judged revision and
date stay unchanged, and a second write produces no diff.

The command runs the seed's `Lander-Regenerate` contract-docs `write` command
from `AGENTS.md`, followed by the corresponding `check`, retaining any declared
arguments. Without that declaration it uses
`node src/base/contract-docs.mjs write`, then `check`. Restore or copy the real
contract generator before syncing; legacy contracts must first be converted to
the standard level-four clause and Status table shape. Review the contract,
`ACCEPTANCE.md` and `docs/CLAIMS.md` together, run touched seed checks, then run
the edition's documented source-lock command **last**, followed by its source
check. Locking and committing remain explicit edition-authoring steps.

If the coverage source has no historical Homepage claims, refresh the recorded
`foundation/runtime/contract-docs.mjs` copy before syncing. The generator accepts
distinct current claims in that case; it still refuses duplicate current claims
and requires every claim from a non-empty historical list to remain unchanged.

## Conformance probes with native revisions

Injection checks re-read each read-only `$from` prerequisite before resolving the
probe arguments. Reference native revision reads in `step.args` so every probe
uses the current revision after the preceding write. Write prerequisites retain
their original outputs and are never executed again to refresh a probe. The
additional arguments must still leave computed classes, facts and disposition
unchanged, and the probe must complete successfully.

Native target checks follow the audit API's `{rows,cursor,differs_from_policy}`
pagination using `after`, including pages containing no rows for this agent.
Both pending and execution targets must match the independent fixture identity;
a target beyond the first page receives the same check.

Base source archives expose their one supplied revision when matching current
workflow bytes during refresh. Unknown older workflow bytes remain seed-owned;
the archive provides no historical versions or migration ancestry. Archive
refresh still refuses legacy records lacking prior source membership and
migrations whose applicability requires unavailable Git history.

## Native-client receipts and consumed preparation

A native-client receipt reader may require both a retained operation key and a
real native client. Its journey fixture must obtain those through the seed's
contained native lifecycle. Empty receipt arguments and the verifier's default
Business credential do not establish that client or operation. The final native
journey hook runs after the standard phases; it cannot prepare a mandatory step
that has already run. Keep native receipt ownership and service-grant checks.

An idempotent native creation can consume its own preparation precondition
(for example, an unused schedule identity or revision zero). Completed mutation
retries use the retained effect facts for current policy and the original native
target for audit. Fresh and pending calls still execute target, classification,
authority and revision checks. Use `currentScopes` for current native grants and
native proof for a required recent human authentication: these admission checks
run on completed retries as well. A retained receipt never executes the mutation
again. See [current admission on replay](#current-admission-on-replay).

## Declare a door subset

The declaration lives in the existing `agent-surface.json` door descriptor:

```json
{
  "capabilities": ["tools", "policy", "pause", "audit", "idempotency"]
}
```

Pass that same array as `capabilities` to `createAgentDoor`. A descriptor alone
cannot change a deployed runtime: conformance checks discovery against the
array and fails a mismatch. Omit the field in both places to retain the legacy
full-door requirements and checks. An empty array, unknown names, duplicates,
a boolean map or an array missing any CORE name is rejected when loaded.

The mandatory CORE names are **tools, policy, pause, audit and idempotency**.
Principal authorization, owner-bound tokens, current scopes, native proofs,
self-escalation refusal, policy refusal, approval controls and consent revocation
remain unconditional. These security duties have no off switch. Native tools
retain their complete declared journeys, classification, output, injection,
replay and audit checks. Core is not permission to omit a native tool's security.

The currently scopeable optional names are:

| Name | Offered when declared | Refused when omitted |
| --- | --- | --- |
| `events` | Built-in `<seed>.events.list`, full retained-event, attribution and cursor checks | Absent from tools/list; typed tool refusal |
| `resources` | Native resource templates and complete policy-controlled reads of returned links | Empty template list; no resource discovery or resource links; typed read refusal |
| `prompts` | Specialist prompts and retrieval checks; at least one must exist | Empty prompt list; no prompt discovery; typed get refusal |
| `subscriptions` | Streaming notification acknowledgement and live pause termination checks; requires `events` | No subscription advertisement; typed listen refusal |

Refusals carry `code: "capability_not_declared"` and the capability name in the
usual tool error metadata or JSON-RPC `error.data`. Authenticated refused tool
and resource calls still receive audit rows. Internal event collection and
native resource visibility adapters may remain in place for audit and event
visibility; they do not expose an undeclared public resource door.

Discovery metadata `_meta["com.runeditrun/capabilities"]` and the conformance report
contain `mode`, `declared`, `refused` and `unscoped`. A declared optional
capability runs its full applicable checks; it is not credited merely for being
listed. Missing declared resources or prompts reject runtime creation; missing
built-in events fails catalogue and event checks. Conformance replaces only the
scopeable omitted families with explicit discovery, listing, typed refusal and
no-effect checks. Existing event definitions and journey steps in the descriptor
are excluded from the effective surface when events are omitted. References to
excluded steps must still validate; dependent native steps are never silently
removed. Native resource links are withheld when resources are omitted.

This first subset does **not** scope multi-sponsor, mail edges, resource refresh,
timed lifecycle, dual host, queued lifecycle or owner-native administration.
They appear under `unscoped`, cannot be selected as capability names, and are
not claimed as refused or proved by this declaration. Existing extra-sponsor,
provider, native journey, replay-admission, durable invocation and webhook
checks continue unchanged wherever supplied. In particular, owner bootstrap,
owner binding, native approvals and audit APIs cannot be switched off: they
carry CORE security. A seed-native journey that mixes these duties with a timed
or second-host scenario must be separated before that family can be scoped.
Keep the corresponding seed contract clauses partial until independently proved;
a subset declaration never promotes contract statuses.

## Installer-issued agent grants

The agent that installs a seed can give itself the seed's own scoped grant for a job, with no person's
click and no hand database write. Install authority is a P-256 key ring that only whoever deploys the
installation can set. The Worker binding `RER_AGENT_INSTALLER_KEYS` contains public JWKs indexed by kid.
Without a ring the route answers an empty 404.

For a Business-managed installation, set the top-level `installerJob` in `deploy.json` to the door's
declared job ID. Leave the key binding to the deployer. On a claimed installation the ordinary
Business-granted deploy checks the pairing, active installation and manager's account grant, then
publishes the public ring. The manager reads `installerKey.{job,kid,keyFile}` from the private
`.rer/deploy/<environment>.json` in its deployment control directory. Resolve the filename beside
that state file and pass the absolute path to `rer agent-grant issue --key`. The live version and
`receipt.config.vars.RER_AGENT_INSTALLER_KEYS` identify the public key. The key belongs to the
Business (`installerKey.business`), not to the computer or executor that deployed it: updates from
that control directory reuse the same private file under whichever executor of the same Business
now holds its approved grant, including after a re-Connect. A missing or changed key, a key the
Worker does not serve, or another Business's authority holds the update.

Wire it by passing `installer` to `createAgentDoor`:

```ts
installer: {
  keys: env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) : null,
  sponsor: () => currentOwner(env),            // the native person every grant acts for
  jobs: [{ id: 'support-drafts', title: 'Prepare reply drafts', scopes: ['support.drafts.prepare'] }],
}
```

Route `POST /api/rer/agent-grants` to `door.handle` beside `/api/rer/agent-policy` wherever the edition filters door
paths. Only a standalone deployment without `installerJob` can declare `RER_AGENT_INSTALLER_KEYS` as an
optional secret in `deploy.json`. Keep the runtime binding in both modes. Leave the ring out of managed
packaging, the published deployment specification and setup fields. Even an optional delivery secret can
become an owner input on import.

Declare each job with the narrowest scopes that do it. `createAgentDoor` refuses a job naming a scope no
tool or resource serves. Apply `agent_door_installer_grants` from `schema/agent-door.sql` in one new
numbered migration (Base's is `default-seed/migrations/core/0048_agent_installer_grants.sql`). Classify the
table as installation authority, `unrelated` in the native artifact map. Portability's bookkeeping already
excludes it from archives and exports, so a restored copy gets a fresh grant from its own installer.

`rer agent-grant issue --origin <app> --key <file> --job <id> --scope "<scopes>" --agent-id <id>
--agent-name <name> [--expires-in <seconds>] --out <grant.json>` posts
`POST /api/rer/agent-grants` with exactly `{"request":"<JWS>"}`. The JWS has header
`{alg:"ES256",typ:"rer-agent-installer-grant+jwt",kid}` and closed claims
`{v:1,aud:"<origin>/api/rer/agent-grants",job,scope,agent:{id,name},expires_in,iat,exp,jti}`, with
`exp-iat` at most 60 seconds and `expires_in` between 3600 seconds and 90 days. A person's cookie or an
Authorization header refuses the request. Answers:

| Status | Code | Meaning |
| --- | --- | --- |
| 201 | — | `{grant:{id,agent,job,scopes,sponsor,issued_at,expires_at,token}}`; the `rerg_` token is shown once and only its SHA-256 is kept. |
| 401 | `grant_unauthenticated` | Not signed by a configured key, wrong audience, expired or malformed claims. |
| 400 / 403 | `job_not_declared` / `scope_not_declared` | Unknown job, or a scope wider than the job declares. |
| 409 | `grant_request_replayed` | That `jti` already minted a grant. |
| 403 | `agent_revoked` | The owner revoked this agent; install authority cannot undo that. |
| 409 | `sponsor_changed` | This agent already acts for an earlier sponsor; mint under a new agent id. |
| 503 | `sponsor_unavailable` | The seed has no active native sponsor. |

The grant's principal is the installer agent `installer:<agent id>` acting for the sponsor, with
`source:'local'`, `clientId:'installer-grant:<grant id>'` and the granted scopes, intersected at every call
with the job's current declaration and the seed's `currentScopes`. Policy, approval, review, audit,
idempotency and native authority apply as for any local credential. A Business stop does not end it.
A new grant for the same agent and job supersedes the last. A grant admits only while its key's kid is still in the
ring (removing a kid ends every grant it minted), its job is still declared and `sponsor()` still names its sponsor.
The list reports each grant's state in the same terms: `active`, `revoked`, `superseded`, `expired`,
`key_withdrawn`, `job_withdrawn` or `sponsor_changed`. Issuance writes an `agent-door.grants.issue`
audit row. The owner sees every grant (never its token) in `GET /agents/api/agents` (`grants`, owner only) and on the
Agents page. `POST /agents/api/agents/:id/revoke` ends the agent's grants at once and refuses new ones.

## Native subject erasure custody

Verified native erasure wins over personal payload retention. Reuse the seed's
BASE-DATA-003 operation, authorization, legal holds, transaction and restore
checkpoint. The agent module creates no erasure journal or second subject lock.
Non-person agent identities are not data subjects.

Apply `schema/replay-aliases.sql` in a new numbered migration, add nullable
`expires_at INTEGER` and its index to `agent_door_calls`, and add nullable
`tombstone TEXT` to `agent_door_agents` (the fresh schema has that column).
Never alter an applied migration. Adopt the matching portability runtime:
`agent_door_replay_aliases` is mandatory installation bookkeeping, excluded even
when an archive policy explicitly includes it. Seeds with their own archive
inventory must classify it as installation-private and reject imported alias
rows; never copy aliases or the installation secret into exports.

Declare an `AgentArtifactMap` in product source. Every installed `agent_door_*`
table must appear once, with its complete `columns` inventory and either a bound
`match: {sql, params}` for this subject or an explicit `unrelated` reason.
`params` names properties of the supplied native `subject` object.
`checkAgentArtifacts(db, map)` is the adoption check: an undeclared table,
missing table or unaccounted column refuses adoption and erasure. Run it in the
seed's adoption/upgrade checks. SQL comes only from trusted product source.

```ts
const map: AgentArtifactMap = { artifacts: [
  // Complete every other agent table too; see the reference's exact declaration.
  { table: 'agent_door_calls',
    columns: ['agent','key','digest','decision_id','created_at','state','outcome','expires_at'],
    match: { sql: "decision_id IN (SELECT id FROM agent_door_audit WHERE json_extract(row,'$.resource.id')=?)",
      params: ['id'] } },
] }
```

`default-seed/src/agent-door/erasure.ts` supplies the complete reference map.
It declares personal custody in calls (`key`, `digest`, `outcome`), approvals
(`saved`, `approvals`, `result`), audit (`row`, `evidence`), reviews (`saved`,
`marked_by`), events (`uri`, `event`) and usage's open text facts in `classes`.
Usage retains numeric measures, currency, counterparty/direction categories and
non-personal agent scope dimensions so erasure does not reset policy allowances.
A native erasure notification keeps its event type and time without reintroducing
the subject identifier after the transactional hook.
Native subject IDs, exact addresses and the imported `sourceUserId` select their
linked decision, approval, review and event rows. Do not select by a common
name alone. Resolve native target IDs before admitting pending execution,
including tools that return only a child row ID.

**A long agent history.** No index can find a person inside `agent_door_audit`, and an
installation keeps every row of it. A map whose matches each repeat that search reads
the whole audit a dozen times in one erasure: with 51,000 rows the reference took 50
seconds on a local database, 24 of them in one batch, close to the 30 seconds hosted D1
allows. So put the search in the map's `decisions: {sql, params}`. It runs once before
the batch and once inside it, and every match takes the ids as the parameter `decisions`:

```ts
const map: AgentArtifactMap = {
  decisions: { sql: "SELECT id FROM agent_door_audit WHERE ... ?1 ...", params: ['values'] },
  artifacts: [
    { table: 'agent_door_usage', columns: [...],
      match: { sql: 'decision_id IN (SELECT value FROM json_each(?2))', params: ['values', 'decisions'] } },
  ] }
```

Code that uses a match outside `agentErasureStatements` gets the same list from
`relatedDecisions(db, map, subject)`. Inside the search, look for the person's values as
plain text first and parse only the rows that have one; the reference's `mentions` does
this. The same database then takes 3 seconds, 1.4 in the longest batch.

**Operator subjects.** Select the operator's own rows by native id and exact
contacts. Also match the operator’s mapped subject specifically at
`saved.businessAuthority.subject`. Avoid matching a policy reference or
installation Business id across all stored JSON because those appear in every
decision's policy evidence. Boundary-checked mentions must skip `person:`
references. Map sponsor identity columns separately, and declare
`agent_door_state` with `retire: { refs: 'policyRefs' }`, supplying
`subject.policyRefs = JSON.stringify(await operatorPolicyRefs(db, operatorId))`.
Import `operatorPolicyRefs` from the module's `index.ts`; it returns native and
mapped Business references, excluding the owner's Business identity. Owner
erasure is outside this recipe. Put `agentErasureStatements` inside the same
native erasure batch, including its portability checkpoint even for retirement
alone. Retirement replaces exact references in unsigned local policy and stored
copies with `person:erased:<erasure_id>`, which matches nobody. Required approvals
stay pending until expiry; retirement never drops an approver or changes the
local revision. Later writes apply the same suppression.

Report two retained items under BASE-DATA-006: the verbatim signed envelope,
which the seed cannot edit or re-sign, until the Business delivers a policy
without the reference; and the value-free, domain-separated SHA-256 suppression
digest and erasure marker, retained to honour erasure across later delivery and
archive restore. Never store a raw retired reference outside
`agent_door_state.envelope`. Equal-sequence refreshes and later revisions can
still name the retired person without darkening the door. The state field
`policy.pending_retirement` counts distinct retired approver/reviewer references;
the Agents page links to Business policy when paired, or the local editor.
The count clears when policy no longer names the reference or marker. In local
policy the marker remains until the owner chooses a replacement.

When the seed has a Business roster, the same `agentErasureStatements` call also
retires the erased operator from it: their `bs_team` row, their entry in
`bs_settings.document` and any editor identity in `bs_overrides`/`bs_audit` go in that
batch, and `bs_retired` (reference migration `0044_business_retired.sql`, source
`modules/business-settings/schema/0003_business_retired.sql`) keeps value-free digests so
the Business's next revision cannot re-create them. A seed with a roster must land that
migration (the table only; it changes no row); without it person erasure refuses with `business_roster_missing_table:bs_retired`.
The seed must not delete `bs_team` itself.

Append `await agentErasureStatements({db,map,subject,secret,tombstone,checkpoint})`
inside the existing erasure transaction. `tombstone` is
`{erasure_id: nativeOperation.id, at: nativeOperation.requestedAt}`.
`secret` is the installation's existing SESSION_SECRET-class private setting,
outside the data store; supply the same setting to
`createAgentDoor({erasure:{secret,fenced}, ...})`. Preserve its lookup lifecycle
for the replay associations it protects. No secret store is added.
`checkpoint()` returns the existing native portability redaction-checkpoint SQL.
The outer erasure already invalidates transfers; include its normal invalidation
exactly once. Selection and row snapshots are checked atomically before redaction
or alias publication. A raced selection refuses the batch and requires a fresh
native erasure step.

The existing erasure `beforeStatements` hook now receives `operation: {id,at}`
in both bounded execution and `nativeStatements`. This is the same native
operation. Keep native holds before opening it. Selected rows are redacted in
place. Arguments, results, subject IDs, names, contact details, free text, traces
and confirming payload digests, including approval summary digests, are removed.
What remains: row ID/sequence, pseudonymous agent ID, existing role/organisation
IDs, tool/class enums, outcome/error/approval enums, approver roles, existing
timestamps and `{erasure_id,at}`. Empty structural fields support existing readers.
Audit integrity is its existing sequence and tombstone; no hash chain is added.

The personal replay key is replaced by an opaque key derived from the call's
decision ID. For replay custody, the retention exception is an installation-private
HMAC-SHA-256 alias of the legacy key, scoped to its agent, under that existing
private setting. `REPLAY_WINDOW_MS` in `erasure.ts` fixes one replay window of
30 days after call completion, with no knob or per-seed override. `expires_at`
is set once at completion; preserve any existing call replay/retention horizon.
Erasure never extends it. Incomplete calls complete as tombstones at erasure time.
For legacy completed calls without a completion time, backfill from `created_at`
(as in reference migration `0039_agent_replay_window.sql`) without extending
retention at upgrade. Install the alias-delete trigger from the schema.
`expireReplayCalls(rt)` purges expired calls on door admission; adopters also
invoke it from their native scheduled cleanup for idle installations. The trigger
deletes each call's aliases in the same transaction, including native cleanup.
At the horizon a matching alias ceases to apply. An old key is a NEW request
under current authorization, never a re-execution of the erased call or recovery
of its value. In-window replay returns only `subject_erased` and the tombstone,
never executes and never echoes payload. Current sponsor, scope, revocation and
Pause admission still apply. Aliases are never exported/restored. The existing
checkpoint refuses older archives that could resurrect original keys or payload.

`erasure.fenced(name,args,ctx)` reads the existing native subject/installation
fence and refuses concurrent capture with HTTP 409
`subject_erasure_in_progress`. A fence that throws its own `ToolRefusal` with that
code sends its details (value-free, such as the erasure's reason) with the refusal. Enforce that fence in every native effect
transaction too. Cancel/hold pending work and approvals there. The reference uses
its pending request/operation and numbered native note/file write triggers.
Late audit, approval/review and event completion cannot overwrite a tombstone.
After commit, native missing-record rules supply no erased payload.

Retire deprecated `agent_retained_evidence_requires_review` functions, call sites
and triggers in a new seed migration once custody is integrated; do not disable
them with flags. Preserve independent legal/regulator holds, identity protections
and restore checks. Prove each subject type through its public erasure/restore
doors, scan every mapped column, replay the old key at now, 24 hours plus 1 ms
and the replay horizon plus 1 ms (a new request), and compare a peer's records byte for byte except references retired to the erasure's marker. Generic module tests
alone do not qualify an adopting seed.

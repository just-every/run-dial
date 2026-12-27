# Updating

Dial is source code that you own. A new version arrives as new commits in the upstream repository, `https://github.com/just-every/run-dial`, with notes on what changed and what to do about it. You pull them from there and merge them into your copy when you choose. This page shows how to take an update without losing data or your own changes.

## How updates arrive

Each version of Dial ships two things you read before you change anything:

- **[CHANGELOG.md](../CHANGELOG.md)** says what changed in plain language, including anything that breaks.
- **[RELEASE.json](../RELEASE.json)** is the exact record for your agent: which behaviors changed, whether the update breaks anything, each database migration with its steps, and written instructions for the agent that applies the update.

Dial does not check for updates or phone home. Nothing changes on your install until you apply it.

## Your changes are yours

You and your coding agent may change any part of Dial: the screens, the rules, the database, the infrastructure. Dial does not lock down a core and an extension area. When an update touches code you have changed, merging, reapplying your changes or rewriting is work for your agent, and it chooses the method. What matters is the result, which is that the updated Dial still does what you asked for.

Whichever way you take an update, keep your own changes and every authored record. Check the result against the behavior you want before you deploy it. Do not regenerate the code over your work.

## Update safely

1. **Read the notes.** Several versions behind? Start with [Coming from an older version](#coming-from-an-older-version). Open the changelog and `RELEASE.json`. Look for `breaking` changes and for new migrations since your version. Note anything that asks operators to sign in again.
2. **Back up first.** On your computer, stop dev with `rer dev --stop` (or preview with `rer preview --stop`) and run `rer export --output exports/dial-before-update.rer` with a new filename, then check that the file exists. If it stops with `archive-payment-entitlements-not-portable`, see [Before the update](#before-the-update). Deploying old code does not undo a migration, and what the old version can no longer do there is listed under [Go back over several versions](#go-back-over-several-versions). For a hosted install, use the authenticated hosted export in [Backups and export](backups.md) and rehearse an empty local restore. When no owner is there to sign in, an agent can [save the hosted database](backups.md#save-the-hosted-database-without-a-sign-in) instead. Use the same source revision for that restore rehearsal, before applying the update. Retain `.rer/deploy/production.json`, the exact source revision and original private settings separately; a deploy record is not a data backup.

   **From v0.1.0 without pnpm on PATH:** that version's `rer export` needs pnpm **10.12.4** for the entire export, even if `rer dev` fetched it earlier. From the old checkout, use this command instead of the plain export above. npm supplies the pinned pnpm on PATH for this command without a global installation:

   ```bash
   npm exec --yes --package=pnpm@10.12.4 -- \
     rer export --output exports/dial-before-v0.2.0.rer
   ```

3. **Bring the new source in.** Let your agent merge it with your changes, then run the project's checks. They cover code style, types, the tests, a replay of the migrations on a local database, the build and accessibility of the booking pages. They need a Chromium for Playwright, which the first command installs, and they start local servers on fixed ports, so stop other local servers first; if a check reports a port in use, close whatever holds it and run it again.

   ```bash
   pnpm exec playwright \
     install chromium
   pnpm run verify
   ```

4. **Apply migrations in order.** Migrations are numbered SQL files in `migrations/core`. They run in filename order. Your agent should never run one out of order or skip one.
5. **Never edit an applied migration.** A migration that has already run on your install is fixed, down to the byte. To change the database again, add a new migration with the next number. The deploy refuses to proceed if the migrations your install has already run are not an unchanged start of the new list.
6. **Deploy.** For a local install, run setup again, which rebuilds and applies new migrations while keeping your owner, data and settings, then start Dial:

   ```bash
   rer setup
   rer dev
   ```

   For Cloudflare, commit the merged source and deploy from the checkout that holds your deploy record, with the same `--environment` as before, because a new environment makes a new install. Deploy reuses the resources it created, applies only the new migrations, uploads the new Worker and checks health. Your existing secrets are kept by name.

   ```bash
   rer deploy --environment production
   ```

7. **Check it.** Sign in and walk through a booking on a test event type. Running `rer deploy --environment production` again with the same build changes nothing and checks health again.

If a migration was interrupted partway, Dial will not replay it by itself. It stops and asks you to review the state first. Restore from your archive into a fresh install if you cannot tell what happened. Also see [Backups and export](backups.md#restore-into-an-empty-install).

If deploy stops with `owned-resource-replaced`, the live Worker is no longer the version Dial last deployed, for example after secrets were saved in the Cloudflare dashboard. Deploy never overwrites a version it cannot account for, so ask your agent to explain the refusal before you change anything in Cloudflare.

## Coming from an older version

`RELEASE.json` carries the instructions of the newest version only. When you are several versions behind, use this page: take every row that came in **after** the version you run, from top to bottom. `version` in your own `RELEASE.json` says which one that is. The changelog has the full text of each. If your version is older than 0.5.14, read the changelog sections up to there as well.

Take all missing versions in one update and one deploy. Setup and deploy apply the missing migrations in order. The quick way back reaches only the version that was deployed just before.

Three things hold whichever version you come from:

- **Answer every waiting request before the update.** A yes given afterwards may be refused.
- **After going back to a version before 0.5.22, agents stop** until the owner sends the company policy again. From 0.5.22 on they go on working.
- **Keep a backup made before the update.** An older version generally cannot read a newer archive. See [Which backup is a way back](#which-backup-is-a-way-back).

### Ask the owner first

- **Blocked addresses** (0.5.21): after the update these people get no more mail from Dial, also no reminder of a visit they already booked. Who still has a visit to come, and who tells them?
- **Agents' bookings** (0.5.22): agents' bookings, moves and cancellations were silent. May Dial now write to the client about them?
- **Waiting requests** (any version): answer each one now.
- **Currency** (0.5.28): once you take money in another currency than US dollars, you should not go back to an older version. Is that all right?
- **Clients without an email address** (0.5.29): Dial can book them and tells them nothing. Who at the desk tells them?
- **Visits from an old booking service** (0.5.30): who looks there, or at the Stripe or PayPal account behind it, whether a visit was already paid, before it is billed?
- **Earlier invoices** (0.5.31) — Who checks Stripe, the old service, desk receipts and outside bills for duplicates and settles any overpayment before billing resumes?
- **Lasting yeses** (0.5.32): which of the kinds under **Goes out without asking you** on `/agents` should stand? One that was taken back on 0.5.24 to 0.5.31 may be there again.
- **Invoices without an answer** (0.5.33): who looks up, from its booking page, each invoice that Dial could not confirm, and settles the ones of cancelled visits in Stripe?
- **Way back**: do the limits under [Go back over several versions](#go-back-over-several-versions) suit you?

### Before the update

| Came in | Do this on the version you run now |
| --- | --- |
| any | Settle every request that waits for a yes. After the update a yes can be refused (`approval_evidence_changed`). Nothing is done then, and the agent must ask again with a new `idempotency_key`. |
| any | Back up. **Before 0.5.25**, once a package, membership, gift certificate or coupon was ever set up, `rer export` stops with `archive-payment-entitlements-not-portable`. Then, on your computer, stop Dial and copy the whole checkout, `.wrangler/state` and `.dev.vars` included, to a private place. For a hosted install, [save the hosted database](backups.md#save-the-hosted-database-without-a-sign-in). |
| [0.5.21](../CHANGELOG.md#0521--2026-12-22) | Compare **Settings → Blocked addresses** with the bookings to come. From here Dial stops all its own mail to each exact address there, queued reminders and receipts too. Tell these people about their visits yourself, or remove the entry. A blocked domain still only refuses new bookings. |
| [0.5.22](../CHANGELOG.md#0522--2026-12-22) | Read the company policy. An `external` rule, or a rule for `*`, decides whether agents' bookings, moves and cancellations write to clients. With neither, they stay silent and the agent must tell the client. |
| [0.5.23](../CHANGELOG.md#0523--2026-12-22) | Check who holds `dial:write`: it now also adds and removes people and shared pages. |
| [0.5.25](../CHANGELOG.md#0525--2026-12-23) | Check who holds `dial:read` (now also bills, desk money and package sales), `dial:book` (now also walk-ins) and `dial:move-in` (now any person's calendar). |
| [0.5.27](../CHANGELOG.md#0527--2026-12-23) | A tool that runs polls with an API key sees who takes part only if the key may also read bookings (`bookings:read`). |
| [0.5.29](../CHANGELOG.md#0529--2026-12-24) | Check who holds `dial:book` (now also clients without an address, a second visit at the same time on purpose, and agreed times on events open for requests only) and `dial:write` (now also turns off one client's reminders and gives a client an address). |
| [0.5.31](../CHANGELOG.md#0531--2026-12-24) | Pause agent handovers and desk invoices. Keep the earlier handovers and original prices for comparison. Have the owner check interrupted invoices in Stripe before any retry. |
| [0.5.32](../CHANGELOG.md#0532--2026-12-24) | Set **Sending outside the company** and **Running services** to **Ask first** and keep any stricter rule. Wait until every request answered with yes shows an outcome. If you already work this way, keep it until the check after the update. |
| [0.5.33](../CHANGELOG.md#0533--2026-12-25) | Do not press an invoice again that ended in an error, and note its booking. After the update Dial refunds at Stripe what a client paid on the invoice of a cancelled visit. If you already gave that money back in another way, tell the client that the refund is coming too. Finish a move or an undo that is under way, or leave it until after the update: an undo that stopped halfway goes on there. If you changed `deploy/wrangler.template.toml`, carry your changes over to `deploy/wrangler.toml.template`, its new name. |
| [0.5.34](../CHANGELOG.md#0534--2026-12-27) | Look in Stripe at every cancelled visit that had an invoice: it must be void, or its payment refunded once. If you gave the money back in another way, Dial still refunds it at Stripe. If the last step of a move answers `move_in_refused`, read `dial.move_in.status`: `completed` means that the whole move is in, so do not undo it for that. |
| [0.5.35](../CHANGELOG.md#0535--2026-12-27) | If an earlier save left you unsure whether an event type was created, check **Event types** in another tab before retrying. If you find the draft, continue there. |
| [0.5.36](../CHANGELOG.md#0536--2026-12-27) | On managed mail, **Contact the host** fails until the update and Dial keeps nothing of the message. Ask clients who may have tried. Give them another way to reach you that somebody checks. Finish every move and undo, and wait until no mail is queued. |

### After the update

List the agent's tools again: descriptions, arguments and answers changed in most versions.

| Came in | Migrations | What is different by itself | What to do |
| --- | --- | --- | --- |
| [0.5.16](../CHANGELOG.md#0516--2026-12-21) to [0.5.19](../CHANGELOG.md#0519--2026-12-21) | none | Nothing. | To let an agent offer private times, grant `dial:offer`, `dial:offer-read`, `dial:offer-handoff` and `dial:offer-times`. |
| [0.5.20](../CHANGELOG.md#0520--2026-12-21) | none | `dial:availability` also reads how full the days are. | Revoke the grant where that is not wanted. |
| 0.5.21 | none | Mail to blocked addresses stops. Merging clients blocks all their addresses if one is blocked. | Look at failed deliveries (`recipient_stopped`). Grant `dial:link` and `dial:stop` if agents need them. |
| 0.5.22 | 0108 | Agents' bookings, moves and cancellations write to clients where policy lets them. | A policy saved earlier keeps its wait, often one day (`P1D`). For 30 days write `P30D`. |
| 0.5.23 | 0110 | With one person, nothing. There is no migration 0109. | Grant `dial:move-in` for moving in. |
| [0.5.24](../CHANGELOG.md#0524--2026-12-23) | 0111 to 0114 | The first agent mail of each kind to a client waits for the owner's yes, also under a rule for `*`. A rule that names `external` and says `autonomous` or `review` is that yes already. Agents with `dial:write` close days without asking. | When several countries share your time zone, such as `Europe/Berlin`, set the business's country. Clients can then type a local phone number; without it they still need `+` and the country code. |
| 0.5.25 | 0115 | `events:read` opens `dial.outside.list`. | Grant `dial:desk-money` to write down money taken at the desk. |
| [0.5.26](../CHANGELOG.md#0526--2026-12-23) | 0116, 0117 | Workflow messages, poll invitations and second nudges stop for everybody who said stop, exact blocked addresses included. | Grant `stops:read` and `stops:write` to carry stops between the company's tools. Connect Orbit in Settings if you use it. |
| 0.5.27 | none | A payment whose time is gone is refunded. A package needs its code, not only an email address. A refunded package ends. | Look once in Stripe for payments without a booking and refunded packages still in use, and in Settings for each webhook marked “Dial does not know who added this”. The changelog says what to do with each. |
| [0.5.28](../CHANGELOG.md#0528--2026-12-23) | 0118 | Nothing. Every amount stays in US dollars. | To take another currency, the owner chooses it under **Settings → Stripe payments → Currency** and checks every price: the number stays, only the currency changes. Set money limits in the company policy again in it. |
| 0.5.29 | 0119, 0120 | Nothing is written to anybody new. A stop of letters that is said again keeps the later day. | Turn off reminders for each client who asked for none. No export says who did. |
| [0.5.30](../CHANGELOG.md#0530--2026-12-24) | none | Nothing is billed or sent. The read of visits to bill says what is still open and which bills need a look at the old service first. | If an agent already passed on bills for moved-in visits, read those days again with `dial.bookings.to_bill` and check each bill under `movedIn` at the old service. Where the company sends invoices from Dial, check each visit's payments before a bill goes out. |
| [0.5.31](../CHANGELOG.md#0531--2026-12-24) | none | Dial invoices stay out of the agent’s bills. The desk withholds a new invoice after payment or credit and for imported visits. Nothing is sent or corrected by the update. | [Reconcile earlier bills](../src/agent-door/README.md#reconcile-earlier-bills) with the owner before billing resumes. Leave older or incomplete drafts for manual review. Look up the visit reference outside Dial before each bill, even after a move or retry. |
| [0.5.32](../CHANGELOG.md#0532--2026-12-24) | none | A lasting yes that is taken back stays taken back. The update takes none back itself and changes no policy, booking or mail. | On `/agents`, take back whatever should not stand. Then decide the policy for both classes, and only then let agents go on. The list to check is in [the agent guide](../src/agent-door/README.md#after-a-lasting-yes-is-taken-back). |
| [0.5.33](../CHANGELOG.md#0533--2026-12-25) | none | An invoice that Dial could not confirm is withdrawn at Stripe when its visit is cancelled, also when an earlier version already cancelled it. What the client paid on one is refunded. Clients get a mail when a refund went through. A business's own booking mails now carry what was paid and the refund rule. | Open each booking with an unconfirmed invoice and press **Look it up at Stripe and send it**. Read your own booking mail texts: take out sums or refund rules you wrote in yourself, because Dial adds them. Make a last capture of the old service and apply it, which also brings in payments made there since. |
| [0.5.34](../CHANGELOG.md#0534--2026-12-27) | none | Under **Ask first**, a later copy of the old book that brings in no booking, no event type and no payment goes in without a request. | Nothing more. Each difference such a copy finds still waits for your answer. |
| [0.5.35](../CHANGELOG.md#0535--2026-12-27) | none | When a new event type’s address is taken, Dial keeps your edits and focuses **Slug** under **More options**. | Enter an unused slug and press **Save changes**. The second draft has its own address and the first event type stays as it was. |
| [0.5.36](../CHANGELOG.md#0536--2026-12-27) | none | On managed mail, clients can write to you from their booking page. Emails with the booking link tell them to write there, because Dial reads no replies. If what a cancellation gives back changes while the page is open, Dial cancels nothing and shows the new terms. | Reload every booking page opened before the update before you cancel on it. Send one message from a booking page of your own and see that it arrives. Answer clients directly, not by replying to that message. Take out words in your own booking mails that ask for a reply. An agent's request to email a client shows placeholders for the client's private links. Keep the second way to reach you. |

### Which backup is a way back

| You have | What it brings back |
| --- | --- |
| On your computer: a copy of the whole checkout with `.wrangler/state` and `.dev.vars`, made while Dial was stopped | Everything, as it was then. Put it back and start the old version. |
| An archive (`rer export`, or **Download backup**) made **before** the update | The records and files, into an empty Dial on your computer, with the version that made it or a later one. Not the live connections, sign-ins or clients' private links. Dial does not restore it into a hosted install. |
| Hosted: a [saved database](backups.md#save-the-hosted-database-without-a-sign-in) from before the update | Every row, into a new, empty database. Not the files or the secrets. |
| A backup made **after** the update | Use the newer version. Versions 0.5.29 to 0.5.36 share the same database schema and can read each other’s archives. |

Each of these loses what was booked since it was made. To go back and keep that, leave the database as it is and follow the next section.

### Go back over several versions

Tell the owner this **before** the update. The older version runs on the updated database. Bookings, clients, money, links and webhooks stay, also what was added since. Never undo a migration.

- **Hosted:** run `rer deploy --put-back VERSION_ID` from the checkout that holds your deploy record. It restores the Worker that was deployed just before, and refuses when it cannot prove what it would restore. Write that version down before you update. Do not deploy from the old source: it refuses the newer database (`changed-or-uncertain-migration-history`).
- **On your computer:** stop Dial, keep a copy of `.wrangler/state`, check out the old version, install and run `rer setup`. It keeps the newer database.

Do this first, still on the newer version. Most older ones cannot do the first two on a newer database:

1. Answer every customer erasure request (`erasure_census_incomplete` on the older one).
2. Make a backup. The older one makes none and restores none from the newer one, so this one brings you forward again and not back.
3. Stop agent work and settle every waiting request. Do not answer one on the older version.
4. Look through queued mail. The older version sends it.

After going back to a version before 0.5.22, agents are refused (`policy_stale`) until the owner sends the company policy again. How is in the 0.5.22 row.

Then take every row above the version you go back to:

| Going back to a version older than | Do first | What you lose there |
| --- | --- | --- |
| [0.5.36](../src/agent-door/README.md#go-back-to-0535) | Pause agents and desk invoicing. Settle waiting requests, finish moves and undos, wait until no mail is queued, check Stripe and back up. Restore signed 0.5.35 on the same store, and restore no backup or old import into it. | **On managed mail, Contact the host fails again**, while emails already sent still send clients there: give them another way. Dial no longer says what a cancellation gives back, and **a client can lose a use or a refund when the free window closes while the page is open.** |
| [0.5.35](../src/agent-door/README.md#go-back-to-0534) | Pause agents and desk invoicing. Settle waiting requests, look up or cancel bookings with unconfirmed invoices, finish moves and undos, wait for queued mail to clear and back up. Restore signed 0.5.34 on the same store. | Both drafts stay. An address already in use can give a general error again. Check **Event types** before retrying. |
| [0.5.34](../src/agent-door/README.md#go-back-to-0533) | Settle every waiting request. Look up or cancel every booking whose invoice Dial could not confirm. Finish every move and undo. Wait until no mail is queued. | Requests give visit times in universal time and mail words as raw settings. A request to bring in a later copy can leave out a payment on a visit whose difference you had settled: read the preview. |
| [0.5.33](../src/agent-door/README.md#go-back-to-0532) | Look up or cancel every booking whose invoice Dial could not confirm. Finish every move and undo. Wake rested reminders. Wait until no mail is queued. | **An invoice whose answer from Stripe is lost can be called failed while the client can still pay it, also after a cancellation.** Do not press it a second time there, and check Stripe before you cancel. Taking out a large move stops halfway. |
| [0.5.32](../src/agent-door/README.md#go-back-to-0531) | Set **Sending outside the company** and **Running services** to **Ask first**, take back every lasting yes and wait until each yes shows an outcome. | **A lasting yes that you took back can return.** Stay on **Ask first** there and never answer with **Yes, to this and later ones**. |
| [0.5.31](../src/agent-door/README.md#go-back-to-0530) | Stop billing and reconcile earlier bills and interrupted invoices with the owner. Back up and keep the same store. | **An invoiced visit can become a bill again.** Check each booking and outside reference by hand. The desk can offer a full invoice after a desk payment or credit or for a silent import. Do not retry drafts there. |
| [0.5.30](../src/agent-door/README.md#go-back-to-0529) | Finish checking every bill under `movedIn` and every visit whose `balance` is not settled. | **Dial no longer warns that a moved-in visit may have been paid at the old service.** Tell the desk and the agent to look there before each such bill. |
| [0.5.29](../src/agent-door/README.md#go-back-to-0528) | Erase whoever asked for it and has no address. Settle the visits to come on events open for requests only. With a connected calendar, wait until no calendar entry is queued. | A new booking needs an email address again, and Dial no longer says which clients hear nothing: tell the desk. Agreed times cannot be booked or moved. |
| [0.5.28](../src/agent-door/README.md#go-back-to-0527) | **Money taken in another currency than US dollars: do not go back.** If you must, settle it and change the currency back to US dollars first. | Amounts in the other currency read as dollars and cannot be refunded or collected. |
| [0.5.27](../src/agent-door/README.md#go-back-to-0526) | Nothing more. | What 0.5.27 closed is open again: a payment whose time is gone is not refunded, and a removed person's webhooks go on. |
| [0.5.26](../src/agent-door/README.md#go-back-to-0525) | Read `dial.stops.read` to its end and keep the answer. Turn workflow messages off and start no polls. | Stops from other tools are not known. Only blocked addresses hold. |
| [0.5.25](../src/agent-door/README.md#go-back-to-0524) | Read `dial.desk_money.list` and keep the answer. Undo moves of other people's calendars that must be undone. | Desk money is not shown. |
| [0.5.24](../src/agent-door/README.md#go-back-to-0523) | Only if you go back to 0.5.22 or 0.5.23: turn mail off first, and on again when the policy asks before `external`. | On those two, agents write to clients without a first yes under a rule for `*`. |
| [0.5.23](../src/agent-door/README.md#go-back-to-0522) | Clear added people's bookings to come, then remove these people. With moved-in bookings, turn reminder rules off. | Shared pages answer 404. |
| [0.5.22](../src/agent-door/README.md#go-back-to-0521) | Nothing more. | Agents' bookings, moves and cancellations are silent again: tell the client. The company policy is no longer renewed (`policy_stale`), so agents stop within minutes, until the [policy step](../src/agent-door/README.md#policy-step-for-a-release-older-than-0108) or the next policy sequence. |
| 0.5.21 | Warn the owner. | **Blocked people get reminders and poll mail again.** |
| [0.5.19](../src/agent-door/README.md#roll-back-with-the-store-intact) | Withdraw every open private offer that an agent made. | Agents cannot recover an offer. |

To come forward again, settle waiting requests and update as before. What the newer version had recorded is there again.

## Keeping your settings

An update should keep your authored data, event types, settings and secrets. Local setup preserves your existing `.dev.vars` file exactly, and a Cloudflare deploy keeps existing secrets by name. A required setting that is missing makes Dial fail loudly and name what is missing, rather than quietly running without it.

## What to do when something looks wrong

Stop, and do not edit applied migrations to make an error go away. Read the error, compare it with `RELEASE.json`, and ask your agent to explain which step failed. If you took an archive in step 2, you can always rebuild a known good local Dial from it.

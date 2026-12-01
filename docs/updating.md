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

1. **Read the notes.** Open the changelog and `RELEASE.json`. Look for `breaking` changes and for new migrations since your version. Note anything that asks operators to sign in again.
2. **Back up first.** On your computer, stop dev with `rer dev --stop` (or preview with `rer preview --stop`) and run `rer export --output exports/dial-before-update.rer --json` with a new filename. Keep the archive and its reported `contentHash`. A migration cannot be undone by deploying the old code, so the archive is your way back. For a hosted install, use the authenticated hosted export in [Backups and export](backups.md) and rehearse an empty local restore. Use the same source revision for that restore rehearsal, before applying the update. Retain `.rer/deploy/production.json`, the exact source revision and original private settings separately; a deploy record is not a data backup.

   **From v0.1.0 without pnpm on PATH:** that version's `rer export` needs pnpm **10.12.4** for the entire export, even if `rer dev` fetched it earlier. From the old checkout, use this command instead of the plain export above. npm supplies the pinned pnpm on PATH for this command without a global installation:

   ```bash
   npm exec --yes --package=pnpm@10.12.4 -- \
     rer export --output exports/dial-before-v0.2.0.rer
   ```

3. **Rehearse the merge away from the live installation.** Follow the
   [candidate walkthrough](#rehearse-in-a-separate-worktree) below with your backup
   and the release you chose. Keep the candidate's changes for review.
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

## Rehearse in a separate worktree

Record the commit currently running your installation and the owner's
requirements that the update must preserve. Use a worktree outside the live
checkout. Fetch the release tag from the upstream seed remote. In the commands
below, replace `upstream` with your Dial remote name (often `origin` if you
cloned Dial directly).

```bash
installed_commit=$(git rev-parse HEAD)
target_tag=v0.5.3
git fetch upstream "refs/tags/$target_tag:refs/tags/$target_tag"
git show "$target_tag:RELEASE.json"
git diff --name-only "$installed_commit" "$target_tag"
git worktree add -b dial-update-rehearsal ../dial-update-rehearsal "$installed_commit"
cd ../dial-update-rehearsal
rer install
```

Restore the backup into this worktree at the original commit, using the original
private settings. For a local backup on the same computer, keep the source
stopped and reuse its local origin. Follow the [restore steps](backups.md#restore-into-an-empty-install).
Compare the original and re-exported hashes before starting the candidate.
Keep the archive and the original commit available throughout the update.

With the candidate stopped and its tracked files clean, merge the tag and
inspect what Git staged:

```bash
git merge --no-ff --no-commit "$target_tag"
git status --short
git diff --name-only --diff-filter=U
git diff --cached --stat
```

Owner settings stored in the database are carried by the restore. A source
customisation such as `src/ext/public-config.ts` merges cleanly when upstream
did not edit the same lines. When Git reports a conflict, compare the changes
on both sides of the merge. Preserve your name, copy and theme and adopt any new
configuration fields the updated code requires. Keep applied migration files
byte-for-byte. If both sides added a migration, inspect their dependencies and
the candidate's applied ledger before renaming or ordering any unapplied file.
Regenerate tracked generated files using the commands in AGENTS.md after
resolving their inputs. Stage the resolved files and review the staged diff
before committing. To abandon the attempt, use `git merge --abort` in the
candidate. Your backup and original installation remain available.

Run the tests relevant to the release and your changes, then the quick checks
and build. Install the pinned Chromium revision to exercise browser journeys.
Reserve `rer verify`, which includes the full application suite, for release
verification.

```bash
rer install
pnpm exec playwright install chromium
pnpm run validate
pnpm run boundaries
rer build
rer setup --owner-email you@example.com
rer dev
```

Use the original owner's address for setup. After migration, check the public
booking page, existing booking data and settings, and a new test booking. Check
the filtered CSV if your version offers it and sign in with each delegated role
you use. Confirm that the new version still enforces
the restrictions on those roles. Reconnect providers and check mail as needed
after restore. Record which checks passed and which need the hosted
environment before you change the live installation.

## Keeping your settings

An update should keep your authored data, event types, settings and secrets. Local setup preserves your existing `.dev.vars` file exactly, and a Cloudflare deploy keeps existing secrets by name. A required setting that is missing makes Dial fail loudly and name what is missing, rather than quietly running without it.

## What to do when something looks wrong

Stop, and do not edit applied migrations to make an error go away. Read the error, compare it with `RELEASE.json`, and ask your agent to explain which step failed. If you took an archive in step 2, you can always rebuild a known good local Dial from it.

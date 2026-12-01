# Backups and export

Dial can write the durable data of a local or hosted install to one private archive file, and restore that file into a fresh, empty local install. Use the full archive for backups and before every update. The Bookings CSV is a reporting extract with fewer columns and is not a restore input.

> [!NOTE]
> Hosted export runs from Settings while you are signed in as an owner. Hosted restore is not offered: restore a backup into an empty local Dial to check that it works.

## Two commands

```bash
rer export --output exports/dial.rer --json
rer import --input exports/dial.rer --yes
```

Use `pnpm run import`, not `pnpm import`. Plain `pnpm import` is a different built-in pnpm command that converts another package manager's lockfile. The extra `run` selects Dial's restore command.

Archives live in the `exports/` folder of your Dial checkout, which git ignores and reset keeps. Give each new export a `.rer` name inside it so the CLI can verify that the dev server will not serve it. An absolute output path outside the checkout is also accepted; served and tracked paths are refused.

Stop dev or preview before exporting or importing. Use Ctrl-C in the foreground terminal or `rer dev --stop` / `rer preview --stop`. If a stop command reports a lifecycle error, retry it with `--json` for the result and verify the original runtime is no longer listening before moving data.

Export writes a new file that only you can read, and it refuses to overwrite an existing one, so give each archive its own name. Keep the archive private: it contains your clients' names, emails and answers. Add `--json` to either command to see the archive's `contentHash`, which identifies its contents.

## Export from a hosted install

1. Sign in to your hosted Dial as an owner through the normal email link.
2. Open **Settings → Export status** and choose **Download backup**.
3. Keep Settings open while Dial prepares the archive. Your browser downloads a dated `dial-….rer` file. Check your downloads and move it to your private backup storage; it contains your clients' names, emails and answers.

Your browser supplies the existing secure session automatically. No cookie copying, local checkout or Cloudflare API token is needed. A local development session cannot use hosted export. The same native owner owns the export job throughout; cross-origin requests and remote imports are refused.

Export briefly puts the source in maintenance after existing request and background work has drained. Requests receive 503, queues retry and the connection watch delays its next check. If writer admissions remain, export refuses with a message to wait or contact installation support. An active export holds maintenance and refuses a competing export. Settings → Export status shows a read-only count and whether an export currently holds maintenance; use **Refresh status** for a new observation. The count does not reserve or guarantee an export.

After the archive reaches your browser, Dial removes the source snapshot and releases maintenance. If preparation or downloading fails, it attempts the same cleanup and shows an error. If cleanup cannot be confirmed, or you close the page mid-export, the maintenance lease expires after five minutes; the old job cannot be downloaded or resumed. Refresh status, then start a new backup. See OPERATIONS.md for export-job cleanup and the support boundary for writer admissions that remain.

In rare cases a request that was cut off mid-write can keep hosted exports from starting. Export status then shows that a write is still held, and Dial offers no way to clear it, because clearing it could leave a backup that does not match your data. Contact installation support; local `rer export` is unaffected. While an export runs, opening a new Settings page can itself be answered with the maintenance message until the export ends.

The archive captures durable D1 records and all FILES bytes and metadata. Queue messages and coordinator alarms are execution state, not transferable authority: pending deliveries are made historical and provider checks must be re-established after restore. Privately retain the original `SESSION_SECRET`, configuration and exact source revision separately. The hosted archive imports with the ordinary local command below.

## What the archive contains

Everything durable:

- Operators, your host profile and your event types, with their questions, availability windows and date overrides.
- Bookings and every time they have been moved to, with the invitee's answers, attendance marks and the history of changes.
- Alternative requests, delivery attempts, settings and the audit trail.
- Calendar connection details and sync state, without the credentials.

Each part of the archive is checked before restore. Restore with the exact source revision that wrote it, including your fork's migrations. Some older archive schemas have an explicit upgrade path, but a later version can reject a schema it does not recognize. For an update rehearsal, restore on the original revision first, then apply the new source and let setup migrate the restored installation. Restore refuses an altered archive or an unrecognized schema before applying archived data.

## What it leaves out

The archive never holds a secret or a live key.

- No Google access or refresh credentials, no sessions, no sign-in or invitation links, no setup or webhook secrets.
- No private manage links for bookings, and no saved email bodies that contain them.
- Not your private settings in `.dev.vars`, including your session secret.

Your Cloudflare token, SendGrid key and Google client secrets are not in the archive either. Keep them wherever you already keep them.

## Keep your session secret

Dial uses the `SESSION_SECRET` in `.dev.vars` to match retry and erasure records for bookings, and a restore refuses settings whose secret does not match the archive. Keep a private copy of `.dev.vars` with your archives, never inside the archive itself and never in git. Reset removes `.dev.vars`, so copy it first.

A hosted install keeps its `SESSION_SECRET` in `.rer/deploy/<environment>.secrets.env` in the checkout that deployed it. `rer deploy --remove` deletes that file, so copy it somewhere private before you remove an installation. To restore a hosted archive, put that `SESSION_SECRET` line in the empty destination's `.dev.vars`.

## Restore into an empty install

Restore only works into an install that has no data at all: no owner, no rows and no files.

1. Stop the source and destination dev or preview runtimes. For a local backup on the same computer, keep the source stopped while the restored destination uses the same local origin.
2. Create a separate checkout at the revision that made the archive. Install dependencies there without starting Dial or running setup, since those commands can create an owner:

   ```bash
   rer install
   ```

3. Restore the private settings from your secret store to `.dev.vars` in the destination root with mode `0600`. Keep the original `SESSION_SECRET`. For a hosted archive, configure the destination's own local origin and mail/provider settings separately from the hosted deployment.
4. Put the archive in the destination's `exports/` with mode `0600`, or give import the absolute path to the private archive outside the checkout. Run the import command above. Import applies the migrations itself, checks the whole archive, then restores it.
5. Run setup with the original owner's email and start Dial; `rer dev` prints the `RER_OPEN` link that signs you in as that owner:

   ```bash
   rer setup --owner-email you@example.com
   rer dev
   ```

   If the local settings use a non-default port, give setup and dev that same port with `--port`.

For a same-revision backup rehearsal, export the imported destination again to a **new** filename with `--json` immediately after import, before starting Dial or editing settings. Compare its `contentHash` with the original export. Verify the original owner, event settings, bookings and retained assets after startup. For an upgrade, separately check those records and behavior after migration, since an intentional schema or data change can change the hash.

If restore fails or is interrupted, keep the archive and start again in another empty destination. If you intentionally reuse an existing local destination, first stop it, back up any data and settings you need from it, then use `rer reset --yes` there before step 3.

The current importer rejects the old unverified version 1 format. If you still have the original installation, update it in place and export again. If you only have the old archive, use the revision that wrote it in an isolated checkout, then update and re-export. See [Operations](../OPERATIONS.md#export-and-local-restore).

## After you restore

A restore brings your data back, not your live connections. Expect to do these:

- **Sign in again.** Your operators are all there, but sessions and links are not. Each operator requests a fresh magic link. The first owner is already claimed, so it cannot be claimed a second time.
- **Reconnect Google Calendar if it was configured.** A saved calendar connection is restored without credentials and needs reauthorization in **Settings** before event types can be published or offer times. Your chosen calendars are remembered. Fixed-link, phone and in-person events restored from a calendar-free install can offer times from their saved schedule and existing Dial bookings once mail is checked; Google Meet still requires a connected Google Calendar.
- **Check mail.** Run **Check sender** in **Settings**. Mail health is reset until you do.
- **Old manage links stop working.** Restore never recreates them. Clients can no longer use the private links from earlier emails. If a client needs to change a booking, you can reschedule or cancel it for them from **Bookings**.
- **Nothing is replayed.** Emails and calendar changes that were pending at backup time come back marked as failed, with the reason that they are historical. Restore sends no mail and touches no calendar.

Read [Calendar and email](calendar-and-email.md) for the connection steps.

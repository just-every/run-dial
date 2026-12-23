# Backups and export

Dial can write the durable data of a local or hosted install to one private archive file, and restore that file into a fresh, empty local install. Use it for backups and before every update. The data is yours, and it leaves in a plain, documented format.

> [!NOTE]
> Hosted export runs from Settings while you are signed in as an owner. Hosted restore is not offered: restore a backup into an empty local Dial to check that it works.

## Take your bookings to another service

The archive below restores into Dial. For a file that a spreadsheet or another service can read, open **Bookings** as an owner and choose **Download these bookings as CSV** under the filters. It holds every booking the filters select, past and to come, not only the page you see. Without a filter that is all of them.

Each row has the service, the person it is with, the client's name, email and phone, the start and end in UTC, the length, whether it stands or was cancelled and why, and whether the client came. It does not hold the clients' other answers, your notes, your private fields or online payments. An agent can read notes with `dial.clients.history` and private fields with `dial.custom_fields.read`.

The clients' own links and reminders belong to Dial. They stop when you close it, so the next service has to send its own.

## Two commands

```bash
pnpm run export -- \
  --output exports/dial.rer
pnpm run import -- \
  --input exports/dial.rer --yes
```

Use `pnpm run import`, not `pnpm import`. Plain `pnpm import` is a different built-in pnpm command that converts another package manager's lockfile. The extra `run` selects Dial's restore command.

Stop `pnpm run dev` or `pnpm run preview` before you export or import. Archives live in the `exports/` folder of your Dial checkout, which git ignores and reset keeps. Give each new export a `.rer` name inside it so the CLI can verify that the dev server will not serve it. An absolute output path outside the checkout is also accepted; served and tracked paths are refused.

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

## Save the hosted database without a sign-in

The download above comes first: it holds the files too, leaves live keys out and restores into Dial. When no owner is there to sign in, an agent that may use the Cloudflare account Dial runs in can save the database before an update. The commands below name it as `rer deploy` does for the `production` environment: `dial-production-db`. Another environment has its own name in that place, such as `dial-staging-db`. If yours differs, `npx wrangler d1 list` shows it.

1. Note the quick way back first. This prints a bookmark: a restore point inside the same database, which Cloudflare keeps for a limited time. It is not a copy to keep.

   ```bash
   npx wrangler d1 time-travel info \
     dial-production-db
   ```

   Going back to it with `npx wrangler d1 time-travel restore` replaces everything written since.

2. Pick a quiet moment: Dial answers nothing while the export runs. Then save the copy under the day's date.

   ```bash
   mkdir -p exports
   npx wrangler d1 export \
     dial-production-db --remote \
     --output exports/2026-12-23.sql
   chmod 600 exports/2026-12-23.sql
   ```

Keep the file and the download link that Wrangler may show private. This file holds more than the archive: names, emails and answers, and also saved letters with clients' private links, and sign-in records.

It does not hold:

- The files in the `dial-production-files` bucket: the hosts' photos, and the logo and fonts of your booking page.
- The secrets: `SESSION_SECRET`, `SETUP_TOKEN`, the mail key and the client secrets of connected services. Without the same `SESSION_SECRET` the saved connections cannot be read.

### Put that file back

`rer import` does not read this file. Try it once on your computer, in an empty SQLite file. Node, which Dial needs anyway, can do that:

```bash
node -e '
const { DatabaseSync } =
  require("node:sqlite");
const { readFileSync } =
  require("node:fs");
const db = new DatabaseSync(
  "exports/rehearsal.sqlite",
  { enableForeignKeyConstraints: false });
db.exec(readFileSync(
  "exports/2026-12-23.sql", "utf8"));
console.log("bookings", db.prepare(
  "SELECT count(*) AS n FROM bookings"
).get().n, "broken links", db.prepare(
  "PRAGMA foreign_key_check"
).all().length);'
```

It should name the bookings you expect and 0 broken links. Delete `exports/rehearsal.sqlite` before you try again.

A D1 database checks links while it loads, and the file names some tables before they exist. So sort it first, tables, then rows, then the rest, and load it into a new, **empty** database, never over one in use:

```bash
awk '
/^CREATE (UNIQUE )?(INDEX|TRIGGER)/ {
  rest = 1 }
{ part = /^INSERT INTO "/ ? 2 : 1
  if (rest) part = 3
  print > ("exports/part-" part) }
' exports/2026-12-23.sql
cat exports/part-1 exports/part-2 \
  exports/part-3 > exports/sorted.sql
npx wrangler d1 create dial-restored
npx wrangler d1 execute dial-restored \
  --remote --file exports/sorted.sql
```

Do not use `--local` in the last command: Wrangler splits the file itself there and stops at Dial's triggers with `statement too long`.

> [!NOTE]
> Tried with an invented, filled local database: the rehearsal and the sorted file each gave back every row. The export and the load have not been run against a deployed Dial yet, on managed hosting or on your own Cloudflare account.

## What the archive contains

Everything durable:

- Operators, your host profile and your event types, with their questions, availability windows and date overrides.
- Bookings and every time they have been moved to, with the invitee's answers, attendance marks and the history of changes.
- Alternative requests, delivery attempts, settings and the audit trail.
- Calendar connection details and sync state, without the credentials.
- Packages, memberships, gift certificates and coupons, what is left on each and which bookings used them.

Each part of the archive is checked before restore. Restore with the same version of Dial that made the archive, or a later one: a later version fills in anything new with its default. Restore refuses an archive from a different or modified version, or one that has been changed since it was written, and says why before it changes anything. A local install that Run Edit Run manages keeps managing its own database upgrades, so export and import work with it as they are.

## What it leaves out

The archive never holds a secret or a live key.

- No Google access or refresh credentials, no sessions, no sign-in or invitation links, no setup or webhook secrets.
- No redemption codes for packages, gift certificates or coupons. After a restore the balance is still there, and the client has a code sent to the email address it belongs to when they book.
- No private manage links for bookings, and no saved email bodies that contain them.
- Not your private settings in `.dev.vars`, including your session secret.

Your Cloudflare token, SendGrid key and Google client secrets are not in the archive either. Keep them wherever you already keep them.

## Keep your session secret

Dial uses the `SESSION_SECRET` in `.dev.vars` to match retry and erasure records for bookings, and a restore refuses settings whose secret does not match the archive. Keep a private copy of `.dev.vars` with your archives, never inside the archive itself and never in git. Reset removes `.dev.vars`, so copy it first.

A hosted install keeps its `SESSION_SECRET` in `.rer/deploy/<environment>.secrets.env` in the checkout that deployed it. `rer deploy --remove` deletes that file, so copy it somewhere private before you remove an installation. To restore a hosted archive, put that `SESSION_SECRET` line in the empty destination's `.dev.vars`.

## Restore into an empty install

Restore only works into an install that has no data at all: no owner, no rows and no files.

1. Stop `pnpm run dev` or `pnpm run preview`.
2. Empty the destination. In an existing checkout, reset it:

   ```bash
   pnpm run reset -- --yes
   ```

   In a fresh checkout, install the dependencies instead, and do not run setup, because setup creates an owner:

   ```bash
   pnpm run deps
   ```

3. Put your original `.dev.vars` back in the checkout root, readable only by you.
4. Put the archive in `exports/`, readable only by you, and run the import command above. Import applies the migrations itself, checks the whole archive, then restores it.
5. Run setup with the original owner's email and start Dial; `rer dev` prints the `RER_OPEN` link that signs you in as that owner:

   ```bash
   pnpm run setup -- \
     --owner-email you@example.com
   pnpm run dev
   ```

To prove the round trip, export again with `--json` and compare the new `contentHash` with the first one. They match when the data is the same.

If a restore fails, keep the archive, do not use that destination, and start again from step 2.

An archive in the older format that earlier versions of Dial wrote cannot be imported here. Restore it with the version of Dial that wrote it, update that install, then export again.

## After you restore

A restore brings your data back, not your live connections. Expect to do these:

- **Sign in again.** Your operators are all there, but sessions and links are not. Each operator requests a fresh magic link. The first owner is already claimed, so it cannot be claimed a second time.
- **Reconnect Google Calendar if it was configured.** A saved calendar connection is restored without credentials and needs reauthorization in **Settings** before event types can be published or offer times. Your chosen calendars are remembered. Fixed-link, phone and in-person events restored from a calendar-free install can offer times from their saved schedule and existing Dial bookings once mail is checked; Google Meet still requires a connected Google Calendar.
- **Check mail.** Run **Check sender** in **Settings**. Mail health is reset until you do.
- **Old manage links stop working.** Restore never recreates them. Clients can no longer use the private links from earlier emails. If a client needs to change a booking, you can reschedule or cancel it for them from **Bookings**.
- **Nothing is replayed.** Emails and calendar changes that were pending at backup time come back marked as failed, with the reason that they are historical. Restore sends no mail and touches no calendar.

Read [Calendar and email](calendar-and-email.md) for the connection steps.

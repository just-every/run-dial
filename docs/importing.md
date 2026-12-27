# Move in from saved scheduling data

For Cal.com or SavvyCal, use the [scheduler API capture guide](importing-schedulers.md).
For Doodle and other schedulers, use the [CSV and calendar templates](importing-templates.md).

Dial reads saved Calendly API responses. **Synthetic-only validation:** examples
written from public documentation have been checked; no real account export has
been supplied. Dial's Worker never receives your source token.

Run on your own computer with Node 22.20.0 and pnpm 10.12.4:

```sh
pnpm move-in:download-calendly \
  --out ./saved-schedule
```

The hidden prompt accepts your personal access token, or use the local
`CALENDLY_TOKEN` environment variable. Never put it in a command argument. Grant
read access to your user, event types, schedules, events and invitees. The fixed
origin receives GET requests only. Paging, redirects and rate-limit waits are
bounded; a failed run keeps no output. A new owner-only folder holds exact response
bytes and a manifest of hashes, sizes and capture times. Existing folders are refused.

A capture holds the bookings still to come. To [see what Dial would have done](#see-what-would-have-happened)
with bookings already past, add the first day you want: `--since 2026-11-01`.

Manual capture uses `/users/me`, `/event_types?user=...`,
`/user_availability_schedules?user=...`,
`/event_type_availability_schedules?event_type=...`,
`/scheduled_events?user=...&min_start_time=...` (active and canceled, so a later
catch-up can see cancellations and reschedules), and each event's `/invitees`,
following every `pagination.next_page` including empty pages. Create
manifest version 1 with capturedAt and files with name, resource, page, size,
sha256 and capturedAt, matching the command's format. No token, request URL or
cursor belongs in the manifest. CSV is not accepted because the reviewed public
help does not specify a complete stable export column schema.

Select manifest.json and all response files together in **Settings → Move in**.
The Overview checklist also links there. Preview writes nothing. It shows the
as-of instant captured when you upload for preview, source host, zone, per-kind accounting and every rejected, changed
or skipped item. Download its JSON report, validated against
`schemas/move-in-report.schema.json`.

| Source | Dial |
| --- | --- |
| User name, zone, slug | Creates host only if none exists; saved profile stays |
| Solo standard event | Draft title, plain description, default duration, color and visibility |
| Several duration options | Default retained; alternatives reported as dropped |
| Group, pooled, collective, ad hoc, poll | Skipped with reason; its bookings below still hold their time |
| Text, multiline, phone, single/multiple choice questions | Required/order retained; disabled questions skipped; free other choice dropped |
| Google conferencing, address, inbound host phone, custom HTTPS | First supported location retained; additional locations reported |
| Other conferencing or custom prose | Draft requires a supported owner-chosen location |
| Associated weekly windows and overrides | Copied to event; past overrides skipped |
| Zone names such as Asia/Kolkata | Read under the one spelling Dial uses |
| Schedule zone differs | Adopt source zone for new host or skip availability; change an existing host's zone in Profile first |
| Undocumented schedule settings | Dial defaults: 15-minute increment, 240-minute notice, 60-day horizon, zero buffers, unlimited daily limit; all reported, with any time before or after that the bookings themselves show |
| Active future event, one active invitee | Confirmed Imported booking; actual occupied times, answers and source location |
| Active future booking on a skipped or deleted event type | Confirmed Imported booking without an event type; the same time, person and answers |
| Meeting passcode (Zoom, Webex) | Not saved by the download or by Dial, in the field or in the join link; the booking keeps the link, which then asks for the passcode the person has in the source's confirmation |
| Paid event type | Draft without a price, and the report says so: the files do not hold the amount. Connect Stripe and set the price and refund terms before publishing |
| Payment already taken for a booking | Named in the report and kept on the booking as "Paid before the move" with its reference. Dial did not take it, so a refund is made at Stripe or PayPal, not in Dial. It can be a deposit, so the note alone does not say that nothing is owed. Dial never invoices such a visit: write the bill for any rest yourself |
| No payment in the saved data | Dial withholds the invoice. Check the old service or its payment processor before billing elsewhere, even if the booking shows no payment. Cal.com and SavvyCal captures supply no payment evidence to Dial |
| Added guests | Named in the report and left with the source; the booking arrives |
| Missing place or invitee time zone | The booking arrives; the report says what to find |
| Time before or after that runs into a neighbor | Both bookings arrive, as the source holds them |
| Several invitees (a class) | Not held; the report gives the time to close in Dial before you publish |
| Past or canceled | Skipped and counted |
| Invitee without an email address | The booking arrives. Dial tells this client nothing, so the report names them: tell them of a change yourself |
| Overlapping confirmed booking | Rejected, named and timed in host zone. If both visits stand, book this one in Dial beside the other on purpose |
| Time a customer is paying for, has been offered or has asked for in Dial | Not held, with the reason; a later capture brings it in if the hold ends unused |

Choose a location, zone or skipped event, then preview again. The first preview upload
captures its as-of instant; selecting files alone does not capture it. Repeated
previews and choice changes use that same upload time. Selecting the files again
starts a fresh upload review and requires a fresh acknowledgment. Applying and
resuming preserve the exact reviewed instant, including its past-booking
classification. An unapplied upload review expires after 30 minutes, or when
you undo an import or sign in with a new session (including after archive
restore); select the files again to start a new review. A runtime restart with
the same signed-in session preserves the pending review. Applied jobs
resume from their saved plan without the upload or that time limit. Applying requires
acknowledgment of losses, overlaps and changes and the same reviewed fingerprint.
Continue import commits bounded batches and shows progress. Reloading lists saved
jobs; resume needs only the stored job and current operator session. Revocation
stops every mutation.

Imported events stay drafts until ordinary publication checks pass. Imported
bookings occupy time against all event types. Invitees keep their original
confirmation and calendar entry. Import sends no email, makes no calendar event
or meeting, queues no delivery and schedules no reminders. It creates an unsent
Dial manage capability with fresh cryptographic randomness for each booking.
Undo followed by a new import creates new unsent capabilities. The private
upload identity stays in browser memory and is excluded from downloaded reports
and whole-install archives. A later operator cancellation sends one ordinary
cancellation email to the invitee and leaves the source calendar entry alone.
An agent cannot move or cancel an imported booking that is still ahead: change it
at the old scheduler, then follow the change in a catch-up.

Undo removes unchanged imported records and retains edited, published,
rescheduled, canceled, attended or noted records with reasons. Events with new
native bookings and required parents stay. An event type counts as edited once its
notice, limits, questions or price were set here, and a booking once it followed a change
at the old scheduler. So undo a move you are not sure about before you set up its
drafts or settle a difference. With the prior import still present,
identical saved data reports “already here” and creates no duplicates. After a
full undo, the same source can be previewed and applied again as a new idempotent
import. If undo retained an edited record or required parent, preview and apply
refuse without writes or saving a new source copy; open the saved job to review
the retained conflicts.

## See what would have happened

Before you switch, **Settings → If you had already switched** runs your old
scheduler's own past bookings through Dial's rules and shows every case beside
what the old service did. Open **Choose what to compare** and choose the files, or
leave them out to use the moves already saved. Without dates it looks at the last
full month; at most 92 days. With several people it looks at one person's bookings
at a time, by that person's hours and event types: your agent asks for each and
gives you a link to each page.

It shows which bookings Dial would have offered at the same time, which it would
have refused and why, where two visits met, times Dial would have left open while the
old service kept them, what the client would have been mailed and when, and the
no-shows and cancellations on record. It uses each event type as Dial holds it
now, or as a move would bring it in, with Dial's starting notice, window, limit
and start step until you set your own.

A booking is judged at the moment it was made, against the visits Dial would have
held by then. The notice, the booking window and the question for an email address
hold for clients on your booking page. You can book inside and without them yourself,
and write down a walk-in, so a visit refused only for those says that you could still
have entered it.

Records that cannot be judged are counted as not known. The files do not hold
appointments in other calendars, blocked time, earlier opening hours, the old
service's messages or anyone who left without booking, and the page says so.
Nothing is saved, changed or sent. A Calendly capture needs `--since` for this.

## Catch up from a newer capture

Keep Calendly live while Dial runs beside it: invitees keep booking, canceling
and rescheduling there. After an import is applied, capture again with the same
command into a new folder and select those files in **Settings → Move in**. A
capture of the same Calendly account previews as a **catch-up**:

- Records already saved by an applied import are matched by their source identity
  and left exactly as Dial holds them, including anything you edited, published,
  rescheduled or canceled in Dial. Only their record of a payment can change, as
  described below. They are never imported twice or overwritten,
  and the catch-up does not save another copy of them.
- New event types and new future single-invitee bookings get the same losses,
  overlap rejections and choices as a first import, stay drafts or arrive
  silently, and get new unsent manage capabilities. No mail, calendar event or
  reminder is created. A new booking on an event type you have opened for
  requests only is rejected with that reason: there Dial holds only times that
  the host booked in it.
- A visit that is moved while both run is moved in the old scheduler. Until the next
  capture Dial still holds its old time and can sell the new one. Look in Dial first
  that the new time is free, and close it there. The next catch-up shows the move, and
  an agent follows it without an email. If you move the visit in Dial yourself, Dial
  emails the client and reminds them from then on, beside the old scheduler: choose
  **Rest reminders** on that booking, or turn them off in the old scheduler.
- A catch-up has its own saved job, resume and undo; undo removes only what that
  catch-up added and puts back the payment records it changed. Undo the newest
  catch-up of an account first. A catch-up keeps an extract of only the records it reviewed, not the
  full pages, which repeat people already imported.
- A capture of a different Calendly account, a capture taken while another import
  is still applying, and records kept by a retained undo are refused with a plain
  message and nothing saved.

The catch-up preview also compares every imported booking that is still in the
future, at either scheduler, with the new capture and lists one difference for each:

| Difference | What Dial does |
| --- | --- |
| Unchanged | Nothing |
| Moved at source | Shows both times in your zone. Calendly reschedules by canceling the old event and booking a new one; that new event is listed here, not imported as a second booking. Someone who moved twice is listed once, at the time that stands. Keep the Dial time, reschedule in Bookings (the ordinary reschedule emails the invitee), or have an agent follow the move without an email. |
| Canceled at source | **Release this time** cancels the Dial booking, frees its time and buffers and records you and the reason in history without emailing the invitee, because Calendly already told whoever has an address there. Or cancel in Bookings, which sends one ordinary cancellation email, or keep it. Keep it when you moved the booking in Dial first and then canceled only its old time at Calendly: releasing it would cancel the new time. |
| Invitee changed | Keep the Dial booking, or change it in Bookings |
| No longer in the capture | Keep it, or cancel it in Bookings |
| Payment changed | Applying the catch-up writes what the source now says as "Paid before the move", also for a visit that is over. A payment the source no longer shows stays on the booking with a note that it may have been refunded |

A difference you kept stays kept at the next catch-up, unless it has changed at
the source. Apart from a payment, nothing changes until you decide. Decisions are possible once the catch-up is
applied, and the list stays in the saved job, the downloaded report (version 2)
and a whole-install archive. Erasing a person removes their rows.

## Switch over

Once an import exists, **Settings → Switch over** (also linked from the Overview
checklist) reads from what Dial holds now:

- each imported event type's old Calendly link beside its Dial link, with its
  status (draft, published, or blocked with the exact publication reason) and a
  downloadable list for your site, signatures and email templates;
- the earliest day Calendly can be closed: the day after the last visit there ends,
  also one Dial does not hold, with how many are still ahead. Until then each invitee's confirmation,
  manage link and reminders still belong to Calendly;
- unresolved differences from the latest catch-up;
- whether the Google destination calendar and the sending address that will own
  invitations and reminders for new Dial bookings pass publication's checks now;
- when the last capture was taken. Bookings made at Calendly after it are not here.

It says when every row is clear and otherwise names the open ones. Dial never
contacts or changes your Calendly account. Whether you close or keep it is up to you.

## Cutover day

Two open booking pages can sell one time twice, because neither scheduler sees
the other's bookings. So Calendly stops taking new bookings before Dial starts:

1. Capture and preview: run the download command, select the files and read the
   report, losses and rejected overlaps. Calendly stays open.
2. Apply as drafts. Imported event types stay drafts; imported bookings hold time
   silently. Set the buffers, notice and limits that no capture contains, and
   connect Google Calendar and the sending address.
3. Stop new bookings in Calendly. Keep the account. Turning an event type off
   also closes its link in every mail you ever sent, and people still press
   those. For each type whose link is out there, leave it on instead, take away
   all its available hours, and put the new Dial link in its description. Then
   open the old link in a private window: it must offer no time and show the new
   link. If it does not, turn the type off. Check one existing booking's change
   link too, since Dial cannot see how it answers.
4. Capture again and apply the catch-up, for bookings made since. Resolve each
   difference, and close every time the report says Dial does not hold.
5. Publish the event types you checked. If Dial still opens on its setup page,
   press **Copy booking link** and then **Finish setup** there. Until you do, no
   other page opens, and only you can move or cancel a moved-in booking.
6. Update your links: download the list under Switch over and replace the old
   Calendly links on your site, signatures and email templates. An old link
   never forwards to Dial. A pooled or team link has no Dial page until you
   make an event type for it.
7. Catch up again while people still move or cancel through Calendly. It alone
   reminds them; Dial sends moved-in bookings no confirmation and no reminder.
8. If you want to close Calendly, wait for the safe-to-close date shown under
   Switch over.

## Keeping both

You can also run the old scheduler beside Dial for good. Neither sees what the other
books, so give each its own hours or its own people, and close in one what the other
sells. Capture again and catch up when you want Dial to know the old scheduler's
newer visits. Each writes to the clients who booked with it.

## Going back to the old scheduler

You can go back for as long as the old account is open. First save what only Dial
holds: **Download these bookings as CSV** under **Bookings**, the notes on your
clients, and the answers of visits booked in Dial. The file has no client notes, no
payments, and of the answers only the telephone number.

1. Stop new bookings in Dial, but leave the event types on. Take out every weekly
   hour they use: **Your hours**, **Other hours**, and the hours of each event type
   that has its own. Under **Dates that differ**, take out each single date you
   opened. Switch alternative requests off too, or requests still come in. Then see
   that each page offers no time. A client who has a visit in Dial can still open
   their link, cancel and write to you, and still gets their reminders; only a new
   time is not on offer. If you turn an event type off instead, a client who tries to
   move their visit reads that their link is not valid. Now capture and settle once
   more.
2. A visit booked in Dial, or moved in Dial, stays in Dial until it is over: its
   client has Dial's mail, link and reminders. Close that time in the old scheduler
   without entering the client there, or two services will write to them. If you
   entered or moved it there as well, turn its reminders off there.
3. If you issued coupons for old packages, put what is left on each back on its
   package now, and tell those clients that the code is no longer the way to book. A
   coupon cannot be taken back, so the hours stay out of Dial from here on.
4. Open booking in the old scheduler, and put its links back. Between step 1 and this
   one nobody can book online, so choose a quiet day.
5. Undo the moves last, the newest first, once you are sure, or leave them in: with no
   hours open they hold nothing up. Undoing takes out every moved-in visit still as it
   came, those that are over too. The old scheduler has kept writing to those clients
   all along.

Keep Dial running until its last visit is over.

## Let an agent do it

A company agent with the `dial:move-in` scope can do every step that happens in
Dial, under your company policy. `dial.move_in.preview` reads the files without
writing. `dial.move_in.compare` says what Dial would have done with the old bookings
of a past period, and links to every case. Ask it after the move is applied
and each draft has its notice, booking window, limits, start step and buffers: the
files do not hold them, and until then the answer uses Dial's starting values. `dial.move_in.prepare` saves the reviewed plan. `dial.move_in.apply`
brings it in, and is the step to hold for approval if you want to decide. It
names only the saved plan, so an approval shows counts and no customer details.
The yes can come days later: a request waits as long as your policy says, up to
30 days. The plan still holds what Calendly held when it was captured, so capture
again and apply that catch-up before you publish. If somebody has booked one of
its times in Dial meanwhile, or is paying for it, has been offered it or has asked
for it, the step is refused and says which; undo the job, then preview and prepare
again, and that booking is listed as not held.
`dial.move_in.status` gives old links, open differences and the switch-over
order. `dial.move_in.settle` follows, releases or keeps one difference, and
`dial.move_in.undo` takes a move back out. An agent call carries up to 1 MiB of
files; use Settings for more.

Your part is the Calendly account: the access token for the capture, stopping
new bookings there, and closing it if you want to.

**Several people.** Add everyone first. `person` then says whose calendar the files
fill. When several people shared one old calendar, `choices.people` gives single event
types to somebody else, with all their bookings:
`[{"sourceId": "<from the preview>", "person": "tomas"}]`. The answer's `fills` counts
what each person gets; check it against what you know before you say yes. An event type
that has moved in keeps its person, and later catch-ups remember the rest. An added
person's hours come along only when their time zone in Dial is the old schedule's zone.
People who each had an account of their own move in one after the other: preview,
prepare and apply one account's files with its `person`, then prepare the next. The files must name accounts with
different handles. Their accounts can share a team event type or a visit with two
hosts. Dial holds such a visit once, for the person whose files name it first, and
lists it under `notHeld` for the other: close that time there. A later capture of an account goes to the same person and touches no
other calendar. Settings, Move in fills the first person's calendar.

Calendly's responses have no
list of people who asked not to be contacted. Give that list to your agent, and
say who only declined news or offers: Dial sends none by itself, and stopping a
person also ends their booking mail, reminders and new bookings.

## Erasure, archives and limits

Deleting an imported booking removes its native and retained personal copies.
All exact raw pages in affected jobs are withdrawn for privacy, since event and
invitee data may span pages. Normalized non-erased peers and job progress survive;
erased sources cannot be replayed. Erasing a person means deleting all their
bookings and requests. Whole-install exports retain imported native booking rows, native identity markers, permanent erasure guards, capture times, old scheduling links and the differences list with its decisions. Private source captures, import plans and journals are excluded because they contain source private links and replay authority. Resume and undo remain available only on the original installation; restored bookings remain marked Imported.

Per-upload limits: 8 MiB total, 600 response files plus manifest, 2,500 source
records, 100 event types and 500 scheduled events; 512 KiB per JSON document.
Dial's field limits still apply, including 25 questions, 50 choices per question
and 5–480 minute duration. Text stays inert, including markup and formulas.
Downloader requests are capped at 1,000, rate-limit retries at three and each wait
at 30 seconds. These local bounds make no hosted capacity claim.

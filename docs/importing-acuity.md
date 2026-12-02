# Move in from Acuity Scheduling

Download the original English CSVs from **Reports → Import/Export → Export appointments**
and **Clients → Import/export → Export client list → All clients**. Clear
**Include canceled appointments** when the export has no status column.
If you export the same range with and without intake forms, select the
intake-form files first in filename order. Dial reviews the first occurrence
of each appointment ID and reports the others.
[Acuity export instructions](https://help.acuityscheduling.com/hc/en-us/articles/16676916553485-Exporting-Acuity-Scheduling-appointments-and-clients)

Save the Dial scheduling host before importing appointments. In **Settings →
Move in**, upload the original CSVs. Check the cancellation-exclusion box if
it matches your export settings. If multiple calendars have upcoming
appointments, choose the one that belongs to this Dial host. For dates
without a time zone or offset, choose the source zone if it differs from the
Dial host’s zone. Review the counts, acknowledge the receipt, apply, and
continue until the job says completed.

| CSV content | Dial |
| --- | --- |
| Client name, email, phone, notes | Private client record even with zero bookings. Dial uses its normalized email identity. Duplicate, existing and invalid-address rows receive individual dispositions. |
| Appointment ID, title, client name and email, start, end, date scheduled | Stable booking identity, title and invitee, exact instants, duration, and source creation time. A daylight-saving fold or gap without an offset is rejected. |
| Source appointment zone | The booking displays the host and source zones. The CSV provides no separate invitee zone. |
| Appointment state | Upcoming scheduled appointments reserve time when it is free of Dial bookings and holds. Past, explicitly canceled and no-show rows are stored as history without reserving time. Explicit no-shows keep their attendance mark. An unknown state without a confirmed export setting is rejected. |
| Calendar and appointment title | Calendar names are reported. Private drafts are inferred from observed title and duration because service definitions are outside the CSV. Upcoming bookings from unassigned or deleted calendars are rejected. |
| Intake answers | Text is carried in column order within Dial’s limits. Attachment and private file links are reported and are never fetched. |
| Payments, codes, appointment notes, appointment phone, labels, scheduler, reschedule dates, relative client appointment age | Supplied values are reported as unmapped. Client phone and notes come from the client export. |

Acuity’s order report, connected API, staff identities and login roles,
recurring hours, service definitions and live entitlement balances fall
outside this import. Clients have no Dial login requirement. Import sends no
invitations, confirmations, reminders or booking webhooks and creates no
external calendar entries or payments. Future bookings get a private Dial manage capability
that import never sends. Original manage links still depend on Acuity.

## Agent HTTP door

Use a native owner or admin session on the same origin. Send the original
name and bytes as one multipart `files` field per CSV.

1. `POST /api/app/move-in/preview` with an `options` multipart field containing
   JSON such as `{"asOf":"2026-12-02T11:00:00.000Z","choices":{"acuityConfirmedOnly":true,"acuityCalendar":"North Studio","zone":"America/New_York"}}`.
   Use the current time on the first preview. Omit choices that do not apply.
2. Review `report.counts` and `report.items`. Each item has a source ID,
   disposition and reason. Keep the returned `uploadIdentity` private and
   use it with the same `report.asOf` when previewing updated choices.
3. After acknowledgment, `POST /api/app/move-in/apply` with the same files,
   choices and `report.asOf`. Add `acknowledged: true`,
   `fingerprint: report.fingerprint`, and the matching `uploadIdentity` to
   `options`.
4. While the job is running, `POST /api/app/move-in/jobs/{id}/resume`. Check
   `job.state` and keep the final receipt. Read the saved job at
   `GET /api/app/move-in/jobs/{id}`. Undo unchanged records via
   `POST /api/app/move-in/jobs/{id}/undo`.

The same files and choices reuse the original job. Catch-up reports rows
already in Dial under `alreadyHere` and includes them in the read totals as
skipped rows with opaque source references. A corrected export or changed
choice can carry previously rejected rows while keeping earlier imports
unchanged. Appointment comparisons cover rows present in the upload. Acuity
exports can be filtered by date, calendar or form, so the absence of an
appointment does not establish its source state.

Use one Acuity account per installation. The limit is 8 MiB, 500 appointment
rows, 100 inferred event types and 2,500 source records, including invitees
and clients. Verification used synthetic CSVs based on Acuity’s public
export documentation and ran against local Dial.

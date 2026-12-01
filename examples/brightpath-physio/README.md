# Brightpath Physio

Brightpath is a fictional Leeds clinic group with 30 practitioners across Headingley, Chapel Allerton, Leeds city centre and Horsforth. This example pilots one shared self-booking diary for Headingley. Dial’s current public scheduler uses a single host profile and shared calendar configuration. The pilot covers that clinic's reception-managed appointment blocks.

## Set up the pilot

1. In a checkout you own, copy [public-config.ts.example](public-config.ts.example) to `src/ext/public-config.ts` and commit that source edit. It supplies the name shown in the booking header, the public description and the teal booking theme. Review the real deployment’s privacy notice before accepting bookings.
2. In **Profile**, save the `profile` values from [clinic.json](clinic.json). In **Event types → New event type**, create the initial assessment and follow-up using the corresponding `eventTypes` and common `settings`. Use Monday–Friday, 09:00–17:00 in `Europe/London`. Remove any default invitee questions and use **Event actions → Turn off alternative requests** if requests are on. Patients bring referral letters to their appointments.
3. For the initial assessment, use **More options → Minimum notice** when creating the event, or open **Hours → When it can be booked** from the saved event. Set **1,440 minutes** so reception has 24 hours to prepare for new patients. Set follow-ups to **240 minutes**.
4. In the first-run checklist, open **Mail check** and select **Check sender**. Open each event, select **Publish**, then confirm with **Publish event**. In-person events can use Dial’s saved hours and bookings without a connected calendar. Copy a booking link and select **Finish setup**. Share `/book/brightpath-physio` on the clinic’s website, or share the direct links ending in `/initial-assessment` and `/follow-up`. Check the profile and event copy and the teal controls in a signed-out browser.
5. Book one synthetic appointment of each type. In **Bookings**, set **Event type** to *Initial physiotherapy assessment* and search by the invitee's name or email. **Download bookings CSV** follows the filters. Verify that the matching row has the correct `eventTypeId` and `eventTitle`.

The fixture uses the native profile and event schemas. For scripted setup on a local test instance, send `profile` to `PATCH /api/app/profile` and send each event with the common `settings` merged into it to `POST /api/app/event-types`. These calls use the owner's session. Finish publishing and copying the canonical link through the checklist. The example uses the existing public config, event type and scheduling controls, with zero migrations or business-specific core edits.

## Delegate integration work

The operations lead remains the owner. Invite the clinic's integration coordinator (for example `integrations@brightpath.example` in local testing) as **API administrator** from **Settings → Workspace access**. Their **API access** page lets them issue and revoke the central diary integration's **Read bookings** credential with an expiry. Their own account cannot open the operator's booking list or download the full archive. Use the owner's account for the backup rehearsal. See [Team access](../../docs/team-access.md) for sign-in steps and the role’s other permissions.

## Rehearse recovery and updates

Back up the exact Brightpath source commit, its durable archive and its private settings. Restore the archive into a separate checkout at that commit and compare the content hash before starting Dial. Then verify the profile, both event categories, the notice rules, the sample bookings and the coordinator’s role. Reissue any integration credential after restoration.

For an upstream update, merge the target release into the restored candidate and rerun those checks. Pay particular attention to `src/ext/public-config.ts` if upstream changed the same file. Keep the Brightpath values and adopt any new required configuration from the release. The [update guide](../../docs/updating.md) gives a reproducible rehearsal.

The local rehearsal started from v0.5.2 and merged the v0.5.3 tag into a
freshly restored copy. The export, import and re-export reported the same
content hash for 47 durable rows and one uploaded image. The source merge had
no conflicts and added no migrations. The Brightpath profile, teal theme, both
appointment categories, notice rules, bookings and administrator role survived
the update. After rechecking mail, a signed-out customer could book a new
follow-up.

A separate rehearsal with Brightpath notes at the top of the upstream
`CHANGELOG.md` produced a conflict there. Keep the upstream release notes
and move the local note into the owner’s own change record.

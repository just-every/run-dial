# Adapt Dial to your business

Use the [checkout quickstart](../README.md#from-an-existing-checkout) and
complete the first-run checklist on an isolated local installation. Keep the
public brand configuration in your fork and edit appointment settings through
the operator workspace. The [Kettle & Crumb example](../examples/kettle-and-crumb/README.md)
contains a brand file and sample profile and event values.

## Set the name, colours, and copy

Edit [src/ext/deployment-brand.json](../src/ext/deployment-brand.json) in your
fork. Every value is public. Set `owner.name` for the booking header and
installed home, `description` for the installed-home copy, `theme.primary`
for booking actions, and `theme.accent` for the booking-page background.
Choose a primary colour with enough contrast against white button labels.
Keep `privacyNoticeUrl` pointing to the applicable notice. The name,
description, and theme are compiled from source. Rebuild before checking a
fixed preview.

In **Profile**, set the public host name, bio, handle, and timezone. In
**Event types**, set the event title, description, slug, and location the
invitee sees. Preview both `/book/<handle>` and `/book/<handle>/<slug>`.
The operator shell, product site, and installer retain Dial's identity.
Booking mail copy can be edited separately in the event's email settings.

## Collect and report a booking category

In the event's **Questions**, add a **Pick one** or **Dropdown** question. For
each option, set the guest-facing label and a stable **Saved as** value. Keep
those values stable when editing the labels. Use a [private annotation](booking-page.md#event-types)
for data an operator adds to an existing record.

Invitees answer on the booking details page. An operator who creates the
booking can also supply the answer. In **Bookings**, select the **Event type**,
then select the **Booking question**. Its answer appears in each matching row
where it was recorded. Select a choice to narrow the list, then use
**Download CSV**. Choose **Any answer** to export every booking matching the
other filters for that event, including older rows with an empty value.

The owner list and CSV use the same filters. An integration using the native
owner session can pass `eventTypeId` and `questionKey` to
`GET /api/app/bookings` or `GET /api/app/reports/bookings.csv`, with optional
`answerValue` for an exact, case-sensitive match on the saved value. With a
question selected, the CSV adds one `answer:<questionKey>` column containing
the saved value. A standard CSV omits answers. Questions marked **Keep this
answer out of links**, removed questions, other kinds, and questions from
another event are unavailable for this report. Use the
[installation archive](backups.md) to back up or restore the installation and
all saved answers. The reporting CSV cannot be imported directly.

## Change a scheduling rule

Set **More options → Minimum notice** on a new event, or **Advanced →
Scheduling limits → Minimum notice** on an existing one. The value is in
minutes. For example, enter `1440` to allow a full 24 hours of preparation.
Choose the event's weekly windows under **Hours**. To verify, open its public
link as a guest and check that the earliest offered time respects the notice
in the host's timezone.

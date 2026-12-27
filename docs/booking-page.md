# Your booking page

Your booking page is what clients see: your profile, your event types, and a three-step flow for picking a time. Your profile lives at `/book/your-handle` and each event type at `/book/your-handle/your-slug`. The address `/` on your install is the front page. Once something can be booked, it shows your business's name and a link to each open shared page and to each person who takes bookings. A page that is unpublished, or that you do not list on your profile, is not named there.

## Your host profile

Open **Profile** in the operator app. It holds the first person's profile. Your agent can [add more people](#more-than-one-person), each with a page of their own. Fill in:

- **Name**, **Title** and **Biography**.
- **Public handle.** This is the address of your booking page: lowercase letters, digits and hyphens, up to 80 characters. If you change it, the old address stops working.
- **Host timezone.** Use a full timezone name, such as Australia/Brisbane. Every availability window uses this timezone.
- **Business country.** Clients can write a phone number the way people in this country do. Dial takes the country from your timezone when the timezone belongs to one country. Some timezones are shared by several countries, such as Europe/Berlin: choose your country, or clients must start their number with + and the country code. A timezone of no country, such as UTC, reads local numbers as American ones until you choose. Your country is not shown to clients, and changing it never changes a number Dial already holds.
- **Focus areas.** Up to six labels.
- **Social proof.** Up to three quotes with attributions, typed by you. Dial never collects reviews.

**Avatar.** In Profile, choose an image within the size and file-type limits to add or replace your picture. Choose **Remove avatar** there to clear it. The current picture appears on your public profile and event pages.

## More than one person

Several people can take bookings in one Dial. Ask your agent to add them; there is no screen for it yet. Each person has their own page address, time zone, working hours, time off, event types and bookings. A booking or a day off for one never changes another's free times, and each client's emails name the person they are seeing.

- **A shared page.** Your agent can also make one page over several people. It offers a time when at least one of them is free and gives the booking to one of those, the one with the fewest bookings ahead. The booking's history says why. The page goes on when only one person is left. A visitor of a page that has closed is shown everyone who can still be booked. The old page of someone who left says that they no longer take bookings here.
- **Calendar.** The connected Google calendar, Google Meet and the picture belong to the first person. For everyone else, Dial checks their hours and their Dial bookings only.
- **A colleague at the desk.** To let somebody work in the operator app, choose **Settings**, find **Workspace access**, enter their email address, keep the level **Owner** and choose **Invite operator**. They get a sign-in link by email and then have the same access as you, settings and payments included: there is no smaller level for a desk. **Remove** next to their address ends it. No agent tool can do this for you.
- **Who sees what.** People you add do not get a sign-in. The operator app shows everyone's bookings together, each in the time zone of the person who has it. The list names that zone when it is not the first person's. New-booking emails go to the operators. Give your agent an email address for a person you added, and Dial also emails them about their own bookings, and what a client writes to them from the page of a booking.
- **Someone is ill or leaves.** Your agent can close a person's day at once, without waiting for your yes, unless your policy holds such changes. The visits already booked stay, and your agent is told which they are. Opening time on a public page still waits for you. Your agent can give a booking to another person in one step, if that person is free. The client gets one email that says who they see now. Dial refuses to remove a person who still has bookings ahead: give those to someone else, or cancel them, first. Their past bookings and reports stay.

## Event types

Open **Event types** and choose **New event type**. Each has an **Event name**, a **Description**, a **Duration** from 5 to 480 minutes and a **Slug** for its address, which you find under **More options**. A slug follows the handle rules. If you change it, the old link and any embeds stop working, but the manage links of existing bookings keep working.

**Location.** Pick **Google Meet**, **Meeting link**, **Host phone number** or **In-person address**. Clients see only the label until they book, then the link, number or address appears in the receipt, email and any connected calendar event. Google Meet requires a connected Google Calendar; the other locations can work without one. For video visits without it, save a fixed **Meeting link**. If you write instead that a link follows, somebody has to send it before each visit: Dial does not, and reminds nobody to.

**Questions.** Name and email are always asked. Add your own, up to 25, as text, textarea, phone number, single choice, dropdown, multiple choice or checkbox, each required or optional. A phone number is read by your **Business country** and stored in one form, such as +61400555013, however the client wrote it. New event types start with an optional Agenda question.

**Scheduling rules.** Also under **More options**:

| Setting | Range | New event type |
|---|---|--:|
| Start increment | 5, 10, 15, 30 or 60 minutes | 15 minutes |
| Minimum notice | 0 minutes to 7 days, entered in minutes | 240 minutes |
| Booking horizon | 1 to 365 days | 60 days |
| Before and after buffers | 0 to 120 minutes each | none |
| Host-day cap | optional bookings per day | no cap |

A buffer keeps free time around a booking without changing the times clients see. A host day is one date in your host timezone.

**Visibility.** Tick **List this event on the public profile**, or leave it off for an unlisted event reached only by its link. Disabling or deleting an event type removes its public page but keeps existing bookings.

**Publishing.** The **Event type readiness** panel names anything missing: an open availability window, a saved location and a passing mail check. If a calendar is connected, it must pass its checks; Google Meet also requires a destination calendar that supports Meet. Fixed-link, phone and in-person events can be published without a calendar. **Publish event type** turns on real bookings from your saved weekly availability and existing Dial bookings. Without a connected calendar, Dial does not check external calendar conflicts. Keep commitments outside Dial out of your weekly windows or close those times with date overrides before publishing.

**Private annotations.** Operators can define fields for event types, bookings and availability requests in Settings, then edit values on each record. The available kinds are text, long text, single choice and checkbox. These annotations are private to operators and are not shown to clients or included in email. Use **Questions** above when you want to collect answers from clients.

Dial has no fixed count of private fields per record type. Add one field at a time. Labels and choice names can contain up to 120 characters. Single choice allows 1–50 distinct options. Text accepts up to 500 characters and long text up to 5,000. For a checkbox, **Clear value** removes the answer. Saving an unchecked box records **No**.

**Planning for larger lists.** Each definition and each saved answer occupies a separate D1 row. Capacity depends on database space, the number of records with answers and their sizes. Settings loads all definitions, and record details load all matching fields, including empty ones. For large lists, measure response size and load time. If those reads approach Worker memory or client limits, add cursor pagination ordered by creation time and ID to both native and agent reads, and page the screens that consume them. Keep sensitive reads subject to company policy across pages. The agent door also limits requests to 1 MiB per body and defaults to 600 requests per minute per agent and sponsoring person.

**Backups and rollback.** Private backups include both tables. Archive parts hold up to 1,000 rows and 16 MiB each. Export checks and local restore validation still load whole tables into memory, so very large installations may also need those checks to work in batches. No database migration is needed for the count change. Pause writes and queues before switching back to v0.5.12. Keep the database intact. That version can read existing fields but refuses new definitions at 20 and rejects archive restores with more than 20 fields per type. Restore expanded archives with v0.5.13 or a compatible later version. Deleting a definition also deletes its saved answers.

## Availability

Availability belongs to each event type. Open **Availability**, choose an event type, and add **Weekly windows** in your host timezone. An end of 00:00 means midnight at the end of that date. **Add date override** replaces the weekly windows for one date, closing the day or opening different hours. Changes never move a confirmed booking.

A time is offered only if it fits your saved schedule, respects your scheduling rules, and clashes with no existing Dial booking. When a calendar is connected, Dial also checks its busy times; if that check fails, no times are offered.

**Timezones and daylight saving.** Clients see times in their own timezone, which starts as their browser's and which they can change. A time skipped when clocks jump forward is never offered, a time repeated when clocks go back is shown twice with different offsets, and a booking keeps its exact moment through any clock change.

**Suggested times.** Each day lists up to five first, each with its reason. Times inside 09:00 to 17:00 for both of you come first, then those with the most free time around them. The rest appear under **Other times**.

## What your client sees

1. **Choose a day and time.**
2. **Details.** The client sees **Confirm this time** with your questions and who receives their answers, then chooses **Confirm booking**.
3. **Confirmed.** A receipt shows the time with its timezone, the location, **Add to calendar** and **Manage booking**.

Dial rechecks your saved schedule and existing Dial bookings at confirmation, plus live busy times when a calendar is connected. If a detail cannot be accepted, Dial names the field and says what to enter, with an example for a phone number. If the time was taken, the client chooses again; if a connected calendar cannot be checked, confirmation stops.

**Manage booking** opens a private link, with no account. Until the start time the client can reschedule on the same picker or cancel with an optional reason. The client can write to the host from the same page at any time, also after the visit or a cancellation, and sees there whether an earlier message went out. If what a cancellation gives back changes while the page is open, such as when the free window closes, Dial cancels nothing and shows the new terms first. The link works for 90 days after the start.

## Alternative requests

Switch alternative requests on with **Enable alternative requests** on the event type's page; the same button turns them off. With them on, clients see **None of these work?** under the times. They pick up to ten future dates and twenty time windows, add their details and an optional note, review, and send. A request never holds a time or makes a booking, and the client gets an acknowledgment email.

Open **Requests** to see them as Submitted, Handled or Closed. **Create agreed booking** turns one into a booking at the time you agreed, whatever your weekly windows say. A clash with another booking or a busy calendar still refuses, and so does your minimum notice until you override it. **Mark handled** or **Close request** emails the client once.

Under **Alternative request email** in the event type's email settings, choose who is emailed about each new request: **Every host** (everyone with access, the default), **Selected people**, or **No email**. Every request still appears in **Requests**, and the client still gets an acknowledgment. The choice applies to requests made after you save it.

**Open requests** lets you start before your calendar is ready. On an unpublished event type it shows only the request form, with no times. Clients cannot book or move a visit there; you book the times you agree with them, from a request or under **Create booking**. It needs a saved profile, alternative requests turned on and a passing mail check.

## Embed it on your site

In **Settings**, under **Embed**, choose the event, then **Copy inline code** or **Copy popup code** and paste it where you want the flow. The first copy asks for your site's address and allows it. Popup adds a button that opens the flow in a window.

Next, set up mail and optional calendar integration in [Calendar and email](calendar-and-email.md).

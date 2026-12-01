# Your booking page

Your booking page is what clients see: your profile, your event types, and a three-step flow for picking a time. Share `/book/your-handle` for the profile or `/book/your-handle/your-slug` for one event type. The address `/` on your install is the front door for operator sign-in.

## Your host profile

Open **Profile** in the operator app. This is the primary host profile. Fill in:

- **Name**, **Title** and **Biography**.
- **Public handle.** This is the address of your booking page: lowercase letters, digits and hyphens, up to 80 characters. If you change it, the old address stops working.
- **Host timezone.** Use a full timezone name, such as Australia/Brisbane. Every availability window uses this timezone.
- **Focus areas.** Up to six labels.
- **Social proof.** Up to three quotes with attributions, typed by you. Dial never collects reviews.

**Avatar.** In Profile, choose an image within the size and file-type limits to add or replace your picture. Choose **Remove avatar** there to clear it. The current picture appears on your public profile and event pages.

## Additional booking hosts

In **Settings**, under **Booking hosts**, choose **Add booking host**. Give the host a unique handle, select their timezone, and set their weekly hours. In **Event types → New event type**, choose that host and give the event a unique slug. Use a meeting link, phone number, or in-person address, then publish and copy the booking link. The event uses that host’s weekly hours by default. Each confirmed booking takes time off that host’s other event types, and other hosts can still take bookings for the same time.

## Round-robin booking

Add at least two calendar-free hosts in **Settings → Booking hosts**. Create a free event type under the host whose handle you want in the public URL. Open the saved draft in **Event types**, enable **Round-robin booking**, choose the pool members and save the host pool. Publish and share the event link.

**Optimize for availability** shows every time a member can take the chosen duration and gives priority to the highest-ranked available host. **Equal distribution** shows times from members furthest behind their weighted share of assignments in the last 30 days. A host with twice the weight has twice the target share in equal distribution. A new host starts with medium priority and weight 1.

Each member’s hours use their own timezone. Event date overrides can narrow those hours. The receipt and the workspace booking record show the assigned host, and invitees can reschedule with that host using their manage link.

## Event types

Open **Event types** and choose **New event type**. Each has an **Event name**, a **Description**, a **Duration** from 5 to 480 minutes and a **Slug** for its address, which you find under **More options**. A slug follows the handle rules. If you change it, the old link and any embeds stop working, but the manage links of existing bookings keep working.

**Location.** Pick **Google Meet**, **Meeting link**, **Host phone number** or **In-person address**. Clients see only the label until they book, then the link, number or address appears in the receipt, email and any connected calendar event. Google Meet requires a connected Google Calendar; the other locations can work without one.

**Questions.** Name and email are always asked. Add up to 25 questions as short answer, long answer, phone number, Pick one, Dropdown, Pick several, or checkbox, each required or optional. New event types start with an optional Agenda question. Choose a non-private Pick one or Dropdown question in **Bookings** to show its answers, filter by a choice, and include the answer in **Download CSV**. See [Adapt Dial](adapting-dial.md#collect-and-report-a-booking-category).

**Scheduling rules.** Set these under **More options** when creating an event or **Advanced → Scheduling limits** when editing it:

| Setting | Range | New event type |
|---|---|--:|
| Start increment | 5, 10, 15, 30, 45 or 60 minutes | 15 minutes |
| Minimum notice | 0 minutes to 7 days, entered in minutes | 240 minutes |
| Booking horizon | 1 to 365 days | 60 days |
| Before and after buffers | 0 to 120 minutes each | none |
| Host-day cap | optional bookings per day | no cap |

A buffer keeps free time around a booking without changing the times clients see. A host day is one date in your host timezone.

**Group seats and waitlists.** Set **Seats per session** to 2–1,000 for a free, immediately confirmed event with one duration and a fixed location. Group events currently use Dial availability with the calendar disconnected. Turn on **Offer a waitlist when a session fills** to let invitees join from the public picker. When a seat opens, Dial emails the next person in signup order. They have up to 30 minutes to finish booking before Dial offers the seat to the next person.

**Visibility.** Tick **List this event on the public profile**, or leave it off for an unlisted event reached only by its link. Disabling or deleting an event type removes its public page but keeps existing bookings.

**Publishing.** The **Event type readiness** panel names anything missing: an open availability window, a saved location and a passing mail check. If a calendar is connected, it must pass its checks; Google Meet also requires a destination calendar that supports Meet. Fixed-link, phone and in-person events can be published without a calendar. **Publish event type** turns on real bookings from your saved weekly availability and existing Dial bookings. Without a connected calendar, Dial does not check external calendar conflicts. Keep commitments outside Dial out of your weekly windows or close those times with date overrides before publishing.

**Private annotations.** Operators can define fields for event types, bookings and availability requests in Settings, then edit values on each record. The available kinds are text, long text, single choice and checkbox. These annotations are private to operators and are not shown to clients or included in email. Use **Questions** above when you want to collect answers from clients.

## Availability

New event types use **Your hours** by default. Open an event type and choose **Hours** to use shared hours or give it **Its own hours** in the host timezone. An end of 00:00 means midnight at the end of that date. Date changes replace the weekly windows for one date, closing the day or opening different hours. Changes never move a confirmed booking.

A time is offered only if it fits your saved schedule, respects your scheduling rules, and clashes with no existing Dial booking. When a calendar is connected, Dial also checks its busy times; if that check fails, no times are offered.

**Timezones and daylight saving.** Clients see times in their own timezone, which starts as their browser's and which they can change. Each time shows its UTC offset. A time skipped when clocks jump forward is never offered, a time repeated when clocks go back is shown twice with different offsets, and a booking keeps its exact moment through any clock change.

**Suggested times.** Each day lists up to five first, each with its reason. Times inside 09:00 to 17:00 for both of you come first, then those with the most free time around them. The rest appear under **Other times**.

## Offer specific times

Open **Event types** and use **Offer specific times** to choose up to 12 times for one recipient. Set when the offer expires and choose whether to hold the times. You can copy the offer link and email text to share yourself.

To have Dial send the offer, select **Email the offer and follow up**, enter the recipient's address and choose **Send offer**. Dial follows up after two and five days if the offer is still open and has a future time. Choose an expiry beyond five days and offer times far enough ahead if you want both reminders to be eligible.

If a delivery runs late, Dial waits the same interval before sending the next message. A failed delivery stops the remaining reminders.

When the recipient books, Dial stops following up and releases the unused holds. The recipient can also decline on the offer page. Dial then closes the offer, releases the holds and emails you once.

## What your client sees

1. **Choose a day and time.**
2. **Details.** The client sees **Confirm this time** with your questions and who receives their answers, then chooses **Confirm booking**.
3. **Confirmed.** A receipt shows the time in both timezones, the location, **Add to calendar** and **Manage booking**.

Dial rechecks your saved schedule and existing Dial bookings at confirmation, plus live busy times when a calendar is connected. If the time was taken, the client chooses again; if a connected calendar cannot be checked, confirmation stops.

**Manage booking** opens a private link, with no account. Until the start time the client can reschedule on the same picker or cancel with an optional reason. The link works for 90 days after the start.

## Alternative requests

Switch alternative requests on with **Enable alternative requests** on the event type's page; the same button turns them off. With them on, clients see **None of these work?** under the times. They pick up to ten future dates and twenty time windows, add their details and an optional note, review, and send. A request never holds a time or makes a booking, and the client gets an acknowledgment email.

Open **Requests** to see them as Submitted, Handled or Closed. On a submitted request for a free, automatic one-on-one event, choose **Suggest times**. Dial checks current availability and shows up to three options in the client’s windows, with any exceptions to published hours marked. Select the times you approve, then choose **Approve and email selected times**. Dial emails the client a private booking link and holds the selected times for up to 24 hours. When the client books one or you close the request, the unused holds are released.

**Create agreed booking** turns one into a booking, and **Mark handled** or **Close request** emails the client once.

Under **Alternative request email** in the event type's email settings, choose who is emailed about each new request: **Every host** (everyone with access, the default), **Selected people**, or **No email**. Every request still appears in **Requests**, and the client still gets an acknowledgment. The choice applies to requests made after you save it.

**Open requests** lets you start before your calendar is ready. On an unpublished event type it shows only the request form, with no times. It needs a saved profile, alternative requests turned on and a passing mail check.

## Categorise bookings by event type

Use a separate event type when a category has its own duration, booking
instructions or scheduling rules. A booking stores its event type identity and
title at confirmation. In **Bookings**, use **Event type** to select the category
and combine it with the invitee search or date filters. **Download bookings CSV**
contains all booking rows matching those filters, including their `eventTypeId`
and `eventTitle`. The CSV excludes answers and private annotations. Use the full
[backup](backups.md) to retain those records.

## Embed it on your site

In **Settings**, under **Embed**, choose a published event. The first copy asks for your site's address so Dial can allow that site to display the booking flow. Paste the copied HTML where you want it to appear.

- **Copy inline code** places the booking flow directly on the page.
- **Copy popup code** places a button that opens the booking dialog.
- **Copy floating widget** adds a fixed **Book a time** button at the bottom right of the page.
- **Copy popup text link** places a text link that opens the same dialog. Keep the link and its script together when you paste the snippet. You can edit the visible link text.

Listen for `dial:date-selected`, `dial:booked`, `dial:rescheduled` and `dial:canceled` on the parent page's `window`. Date selection supplies `event.detail.date` in `YYYY-MM-DD` form. Booking, rescheduling and cancellation supply `event.detail.bookingReference`. If the event type has a thank-you page, the parent navigates there after it receives `dial:booked`.

Next, set up mail and optional calendar integration in [Calendar and email](calendar-and-email.md).

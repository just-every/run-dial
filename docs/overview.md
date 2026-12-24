# Overview

Dial is a self-hosted scheduler for one business or one independent host. Clients pick a time on your booking page, and Dial records the booking, emails everyone and gives the client a private link to move or cancel it. If you connect Google Calendar, Dial also creates a calendar event. It runs on your own Cloudflare account. Bookings are stored there, and Dial sends booking details to your own SendGrid account and, when connected, Google account, not to a service Dial's authors run. Think of it as a Calendly alternative that you own.

## Who it is for

Dial is for a small business that takes appointments: a consultant, a clinic, a studio. You set up a host profile and one or more event types, such as a 30-minute intro call. If several people take bookings, your agent can give each of them [a page, hours and bookings of their own](booking-page.md#more-than-one-person). You can invite other people to run the workspace with you, and they all have the same access.

An event type can be free or paid. For a paid one, you connect your own Stripe account and set a price, or a price for each length you offer; see [Stripe payments](install.md#stripe-payments-optional). Prices are in US dollars until you choose [another currency](install.md#currency). Your client pays on Stripe's checkout page while Dial holds the time for 10 minutes, and the booking is confirmed only when Stripe's signed payment event reaches Dial. The receipt, the client's manage page, the emails and your booking record show the amount and Stripe's reference. You can take a deposit and have Dial email your client a link to pay the balance before the meeting, and state a cancellation policy: cancelling inside the free window refunds your client automatically, and after it a late-cancellation fee you stated is charged to a card your client agreed to save; a no-show fee works the same way after you mark the no-show. You refund in full or in part, with a reason, from the booking record. Without a cancellation policy, your client's own cancellation refunds nothing automatically. Turn on Stripe Tax to add US sales tax by your client's billing address: the tax is shown before they pay and on their receipt. Every payment sends one receipt with your business name, the amount, the tax and Stripe's reference to your client and to you, and you can invoice an unpaid booking from its record on an invoice Stripe hosts. Try a paid event type in Stripe's test mode before you take real payments.

If you need a connected calendar for each person, weighted round-robin or meetings with several hosts at once, Dial is not the right tool. See [what Dial does not do](#what-dial-does-not-do).

## How a booking works

Here is the whole journey, first from your client's side and then from yours.

**Your client:**

1. Opens your booking page and picks an event type.
2. Chooses a day and a time. Times show in their own timezone, and Dial suggests up to five good ones first.
3. Fills in their name, email and any questions you asked, then confirms.
4. Sees a receipt, gets a confirmation email, and can add the booking to their calendar.
5. Uses a private link to reschedule or cancel, with no account needed.

If nothing suits them, they can send you a request with other dates and times instead.

**You:**

1. Set up your profile, mail and availability, and publish an event type. Google Calendar is optional for fixed links, phone calls and in-person bookings; Google Meet requires it.
2. Share the booking link, or embed the booking flow on your own site.
3. When someone books, Dial rechecks your saved schedule and existing Dial bookings, then records the booking and emails you and your client. With a connected calendar, it also rechecks live busy times and creates a calendar event; if the calendar cannot be checked, confirmation stops.
4. Manage bookings and requests from your Dial workspace. You can reschedule, cancel, mark attendance or create a booking for someone yourself. Filter bookings by lifecycle state, future or past start, event type, date range or failed external delivery, then search invitee names and email addresses. Add private annotations to event types, bookings and requests. Open the scheduling report from Bookings to see, for a period and an event type, what was booked, moved, canceled, attended, paid for and refunded; each figure says what it counts and lists those bookings.

Read [Your booking page](booking-page.md) for every setting, and [Calendar and email](calendar-and-email.md) for what Dial sends and reads.

### Before you invoice a visit

Open the booking and read **Payments**. If Dial already has an invoice, check that invoice in Stripe. An open invoice may still take payment. A refund or a void leaves you to decide whether anything is due. If Dial could not confirm what happened, check Stripe before asking the client to pay. For a deposit, check the existing balance.

Dial withholds **Issue invoice** for a [moved-in booking](importing.md) or a visit with money recorded at the desk. Check the old service and your receipts, including any refunds. Compare amounts in the same currency. A desk entry leaves any Stripe invoice or balance open.

If you bill elsewhere, look up the **Visit reference** in that system first, including for bills prepared on an earlier version. Use the reference shown in Payments or supplied by your agent. It stays the same after a move. Use the existing bill if there is one. Hand an agreed bill to a client without email.

## What Dial does not do

Dial stays small on purpose. It does not offer:

- Multiple workspaces, or roles and permissions. Other people who take bookings get no sign-in or connected calendar of their own.
- Weights or priorities in sharing out bookings, or meetings that need several hosts at once.
- Waitlists, class passes or resource capacity. One start can hold several people: your agent sets how many, up to 1,000, on a free event with one length, one location and no connected calendar. There is no screen for it yet, and the booking page does not show how many places are left.
- Taking money at the desk. An agent can write down what a client paid you there, and Dial adds up the day, but the note is no payment and is in no revenue figure. Paid bookings through your own Stripe account, with deposits, refunds, cancellation or no-show fees, sales tax, receipts and invoices, are included, and so are packages, memberships, gift certificates and coupons. Each package or coupon is for one event type.
- Recurring booking series.
- A marketplace, ratings or reviews from clients.
- Text messages, WhatsApp, phone automation, a CRM or marketing campaigns.
- Changing reminder times. Reminders always go out 24 hours and 1 hour before a booking.
- Automatic acceptance of time or location changes made by hand to a booking's calendar event. Dial records the difference and leaves the booking time as it is.
- AI ranking of times. Suggested times follow fixed rules.
- Native mobile apps. Your Dial workspace and booking pages work in a browser.

## Before you rely on it

Try a test calendar and a test event type before you take real appointments, and use Stripe's test mode before real payments. A Google connection set up as a test app needs reconnecting every week; [Calendar and email](calendar-and-email.md#connect-google-calendar) explains when.

You can export your data from a local install or, from Settings, a hosted one. Restore goes into an empty local installation; hosted restore is not offered. See [Backups and export](backups.md) for the commands and the private settings to keep.

Booking search uses literal, full Unicode case-insensitive substring matching. Operator annotations are private to the workspace and are not included in public pages or outgoing mail.

## Cost and limits

These figures are estimates for planning. For one host and 1,000 bookings a month, the estimate covers Cloudflare: the Workers Paid plan, about 5 US dollars a month. It does not price SendGrid, which sends Dial's email, so check SendGrid's plans against your mail volume. Google Calendar has no charge inside its standard quota.

- Up to 10 operators and 100 event types.
- Up to about 10,000 bookings a month and 100,000 in all.
- Per visitor address: 120 public requests a minute, 10 booking changes a minute and 5 alternative requests an hour. The app's own script, style and font files count against the same 120 a minute; only its fingerprinted scripts are cached by browsers for a year.

## Start here

1. [Install](install.md) takes you from the source to a working Dial, on your computer or on Cloudflare.
2. [Your booking page](booking-page.md) covers your profile, event types, availability and the client experience.
3. [Calendar and email](calendar-and-email.md) connects Google Calendar and SendGrid.
4. [Backups and export](backups.md) saves a private copy of local or hosted data and restores it into an empty local install.
5. [Updating](updating.md) shows how to take a new version safely.

The [changelog](../CHANGELOG.md) lists what is in each version. Dial is MIT licensed; the license is in [LICENSE](../LICENSE).

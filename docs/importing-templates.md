# CSV and calendar move-in templates

In Settings → Move in, select four UTF-8 files together. These templates work
for Doodle or another scheduler whose data you can export or transcribe. Dial
never contacts that account. Each capture belongs to one stable source account.
Keep its account ID and record IDs unchanged when capturing again.

The files are `source.json`, `event-types.csv`, `availability.csv` and exactly
one of `bookings.csv` or `bookings.ics`. CSV uses a header row, commas, doubled
quotes inside quoted fields and quotes around a field containing a comma or
newline. An empty bookings file still has its header row. All times and IDs must
come from the source; the examples below are templates to edit.

`source.json` identifies the source and its capture time:

```json
{"version":1,"accountId":"my-scheduler","name":"My workspace","handle":"my-workspace","timezone":"UTC","capturedAt":"2027-01-01T00:00:00.000Z"}
```

`event-types.csv`:

```csv
id,title,slug,description,duration,color,listed,location_type,location_value
consultation,Consultation,consultation,Project consultation,30,#176b5a,true,in_person,Main office
```

Duration is in minutes. Listed is `true` or `false`. Location type is
`in_person`, `fixed_link` (an HTTPS meeting URL), or `phone` (the host's number).
Every event arrives as a draft. No source payment, workflow or message settings
are enabled automatically.

`availability.csv`:

```csv
event_type_id,kind,day,start,end
consultation,weekly,monday,09:00,17:00
consultation,date,2027-01-12,,
```

Weekly rows use full lowercase weekday names. Date rows use ISO dates; an empty
start and end close that date. Times are wall-clock `HH:MM` in the source zone.
If Dial already uses a different host zone, explicitly adopt the source zone or
skip its availability in the preview. A file with no availability has only its
header; the preview tells you to configure availability.

`bookings.csv` header:

```csv
id,event_type_id,title,start,end,created_at,name,email,timezone,location_type,location_value,status,answers
```

Use the source booking's stable ID, its event ID, ISO instants with explicit
offsets, the original creation instant, the invitee's real name and email address,
an IANA timezone, a complete source location, and status `confirmed` or
`cancelled`. Answers is blank or a JSON array of objects with `question`,
`answer` and integer `position` fields. Quote that JSON as a CSV field.
Leave `email` empty for a client who never gave one; never make one up. The booking
arrives like any other and Dial tells that client nothing, so the preview names it:
tell them of a change yourself. Bookings with the same name and `phone` belong to one
client. Without a phone number each such booking is a client of its own, because two
people can have one name; put them together under **Clients**.
Five more columns are optional:

- `phone`, the client's telephone number. Dial keeps it on the booking.
- `buffer_before` and `buffer_after`, the whole minutes kept free around that
  booking. Without them a new booking can start the moment a moved-in one ends.
- `paid`, what the client had already paid for it, such as `40.00 USD`. Dial keeps it
  on the booking as "Paid before the move", so nobody bills it again. For a visit
  paid with an old package or gift certificate, write the full price of the visit.
  For a deposit write the deposit, in the currency it was paid in: your agent then
  sees what is still open on the price you name. Dial converts no currency. Empty and
  `0.00` both arrive as nothing on record, and your agent is told to ask you.
- `no_show`, `true` when the client did not come and `false` when they came, on a past
  booking whose status is `confirmed`. Leave it empty when the old records do not say.

Do not place API credentials in any file.

Alternatively, `bookings.ics` contains a VCALENDAR with VERSION:2.0 and
PRODID, then one VEVENT per booking. Required properties are:

| Property | Value |
| --- | --- |
| UID | Stable source booking ID |
| X-DIAL-EVENT-TYPE-ID | ID in the event types file |
| SUMMARY | Booking title |
| DTSTART, DTEND, CREATED | UTC instant such as `20270105T150000Z` |
| ATTENDEE | A `mailto:` URI, with the invitee's name in its CN parameter. End it at `mailto:` for a client without an address |
| X-DIAL-INVITEE-TIMEZONE | IANA timezone |
| X-DIAL-LOCATION-TYPE | Same location types as CSV |
| LOCATION | Complete source meeting location |
| STATUS | CONFIRMED or CANCELLED |
| X-DIAL-ANSWERS | Optional JSON answers array, with calendar text escaping |
| X-DIAL-BUFFER-BEFORE, X-DIAL-BUFFER-AFTER | Optional whole minutes kept free around the booking |
| X-DIAL-PAID, X-DIAL-NO-SHOW, X-DIAL-PHONE | Optional, as `paid`, `no_show` and `phone` in CSV |

Calendar text supports folded lines and escaped newlines, commas, semicolons
and backslashes. Recurrence must be expanded into individual bookings first.
Duplicate properties, multiple invitees and local or all-day instants are
refused rather than guessed.

## Several people

Save one set of files for each person, with that person's event types, hours and
bookings, and give each set its own `accountId`, `name` and `handle`. Use a
different event `slug` for each. Add the person in Dial first. Your agent then
moves each set in with `person`; Settings fills the first person's calendar.

Dial takes in one set at a time. The next one can only be looked at when the one
before is completely in, and under **Ask first** each waits for a yes of its own. If
everybody worked in one old account, one set for all of them needs one yes: write an
event type for each person who offers it, and your agent gives each to its person with
`choices.people`. Keep that `accountId` and the same sets for every later catch-up.

## From Acuity Scheduling

Save these from Acuity's API with the owner's user ID and API key. All are reads:
`appointments`, `appointment-types`, `calendars`, `certificates`, `clients`,
`forms` and `blocks`.

- One Acuity account holds every person, and a type there can belong to several of
  them. Write one event type for each person who offers it, for example `7002-ann` and
  `7002-ben`, and put each appointment under the one of its `calendarID`. Save them as
  one set for everybody, or as one set for each person with the account IDs
  `1234-ann` and `1234-ben`: [Several people](#several-people) says what each asks for.
- Acuity's API gives no weekly hours. Read them, the notice and the limits off its
  own **Availability** screen, or ask whoever keeps them.
- What the desk wrote in an appointment's notes, such as cash taken, has no column.
  Read the notes, have the desk confirm each amount, and write it in `paid`.
- `appointments` answers with at most 100 rows, latest first, unless `max` asks
  for more. Count the rows against Acuity's own calendar before you move.
- Cancelled appointments are left out unless asked for with `canceled=true`. For a
  catch-up, save those too and write them as `cancelled`. A booking that is only
  absent is listed as missing, not as cancelled.
- Acuity takes clients without an email address, and so does Dial. Leave `email` empty
  and write their number in `phone`, as described above for `bookings.csv`.
- `datetime` has an offset without a colon, such as `-0600`. Write an ISO instant.
- `paddingBefore` and `paddingAfter` of an appointment type go in the bookings'
  `buffer_before` and `buffer_after`. Set the same buffers on the draft event types.
- An appointment handed to another person keeps its Acuity ID. In the next catch-up
  write it as `cancelled` in the first person's files and as a booking in the other's.
- `amountPaid` goes in `paid` with the currency, such as `40.00 USD`. When
  `certificate` names a package, write the full `price` instead.
- Acuity marks a client who did not come as `canceled` with `noShow` true. Write that
  appointment as `confirmed` with `no_show` `true`, not as `cancelled`.
- Prices, deposits, intake questions, limits and notice are not in the templates.
  Set them on each draft before publishing.

## Packages and gift certificates from before

Dial takes no balances from another scheduler's files. What is left on a package
can live on as a coupon, which only an owner can issue: **Settings → Packages,
memberships and credits → Configure products and issue coupons**.

1. List every code with something left: client, email address, event type, visits
   left and last day. Use what is left after the visits already booked. Acuity's
   count is already that, so subtract nothing.
2. Set the event type's price in Dial and connect Stripe first. Without both a
   coupon cannot be used, even when nothing is left to pay. Give each event type a
   title that says whose it is, because the owner chooses it by title.
3. For each one issue a coupon on that event type: a product name, which the client
   reads when they use it, such as "Follow-up package", the client's email address, the
   full price of a visit as the discount, the visits left as the uses, and the days
   until it runs out. It ends at the hour it was issued, so add a day. A gift
   certificate is one use of what is left on it. A coupon cannot be changed or
   withdrawn, so check each line before you issue it.
4. Dial shows the code once, when you issue it, and sends the client nothing. Write to
   them yourself. They book with that email address or with the code.

A coupon works on one event type. With two people offering the same visit, ask the
client whose it is for. Coupons work on the booking page only: a booking you make
yourself under **Bookings** uses none, and neither do bookings that were moved in. An
address on your do-not-contact list cannot book, with a coupon or without.

## What the preview says

Preview lists every unconsumed field by its source name, plus changed defaults,
skipped events and rejected bookings. Download its report and acknowledge the
losses before applying. Future single-invitee bookings occupy time silently;
past, cancelled and overlapping bookings are listed instead of imported. Review
every draft before publishing. Apply, resume, undo, source identity, private
capabilities and erasure follow the [move-in rules](importing.md).

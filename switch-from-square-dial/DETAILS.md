# From Square Appointments with a card reader to Dial: a month played through

Not for merge. An invented company, invented people, example.com addresses.

Tidewater Tails is a dog groomer with one helper in Portland, Maine: Rosa owns it, and Dev grooms too, each with a calendar of their own. Open Thursday to Saturday. A visit takes 15 to 150 minutes by breed. Most clients text the shop phone, and four of those with a visit ahead have no email address. Clients pay at the desk after the visit, in cash or on the Square card reader, which stays.

A fresh agent that had never seen Dial was the shop's helper from 28 December 2026 to 31 January 2027. It had the shop's facts, the old files, the public source and guides, and the owner's sentences. A second fresh agent repeated what had failed, on the mended version. A third saw only the records and counted.

## Result

The company got to money in the bank. 22 visits took place and were paid, 1,445.00 dollars. The bank agrees to the cent, also with the refund and the card that ran twice. No visit was doubled and none was missed. One visit, a walk-in, is missing from the book of the starting version, though the money was kept. The drawer was 10.00 short on 16 January; the helper said so and changed nothing to make it fit.

One company shows ways it can go, not a rate.

## What stood in for what

| Part | How it was played |
|---|---|
| Dial | The real production build, on local storage, with a moved clock that went in steps of 30 to 120 minutes |
| Square | Files in the shapes of its public API: bookings in windows of 31 days, customers in pages, catalog, team, business profile. A second capture on 4 January |
| Card reader and bank | One file a day in the shape of the payments API, and the amounts the owner read out |
| Mail | A stand-in that kept each message |
| The shop's texts | A small command with an inbox and an outbox. It does not show whether a text arrived |
| The way in for the agent | Dial's agent door takes a signed credential from a Business, or an installer grant that is off and read-only. Neither was at hand, so a local issuer signed the helper's calls and a small command carried them. This is not a way a real owner has today |

Reminders due an hour before a visit left 13 to 44 minutes before it. That comes from the hourly steps of the clock and says nothing about Dial.

### What of Square could be read

Readable: the public API specification and the type definitions of the public Node client, both on GitHub. Assumed, because the pages could not be reached: what the dashboard's own CSV files hold, the help pages, plan prices and today's card fee. 2.6 percent plus 15 cents was used. Do not print a Square price or fee from this work.

What the files do not say, as played: whether a dog came to an old visit, what was paid for it, and whether Square sends reminders.

## The stops, worst first

| | What happened | Place | State |
|---|---|---|---|
| 1 | Money taken at the desk has no place in Dial. No list of who owes, no drawer, no partial payment or refund. The helper kept three private fields on each visit, a file a day and a page of its own. All of the shop's money answers came from those | migrations/core/0068_stripe_payments.sql:77-90, `provider = 'stripe'` | Open. Cure below |
| 2 | A visit that took place without a booking could not be written down. The refusal said to repeat the call with an argument it already had. Gus's nail trim, 18.00, never got into the book | src/agent-door/booking-actions.ts | Mended: Write down a visit that took place without a booking |
| 3 | Dev fell ill the day before. The client's 24 hours were over, so the agent could not give the visit to Rosa. It booked a second one, and the owner had to find and cancel the first. The client's address got "cancelled by the host" for a visit that took place | src/agent-door/host-exception.ts | Mended: Let the host's own late change through an agent, with the owner's yes |
| 4 | The CSV move-in refused every file because one booking had no email address | src/core/features/move-in/providers/generic.ts | Mended: Name a booking without an email address. The visit is named, not held |
| 5 | The move-in fills the first person's calendar only. The helper entered all 14 visits one by one | src/agent-door/move-in-tools.ts:18-24 | Open. Cure below |
| 6 | Nothing starts the agent, and Dial sends no texts. Reminders went out only when the owner wrote. The shop is closed on Wednesdays, so Thursday's reminders hung on one message. A client who texted on Tuesday was answered on Wednesday evening | docs/CLAIMS.md, FLOW-002 | Open |
| 7 | "Revenue $0.00" in a week that took 571 dollars | src/core/features/reports | Mended: Say that the report counts online payments only |
| 8 | No page led to the bookings file, and it left out whose visit it was, the phone and whether the client came | src/core/features/bookings/ui/booking-export-link.tsx | Mended: Let an owner take the bookings along |
| 9 | The owner's pages did not say whether a visit was Rosa's or Dev's | src/core/features/bookings/ui | Mended: Say whose visit it is |
| 10 | A moved visit was listed under "Has a failed delivery", because its old reminders were set aside | src/core/shared/set-aside-mail.ts | Mended: Stop calling a moved visit's old reminders a failed delivery |
| 11 | "Cancel booking" sits under More. The owner looked for it for a while | src/core/features/bookings/ui/booking-detail.tsx:45 | The refusal now says where: Say where the host finds the button. The page is as it was |
| 12 | A client without an address needs a made-up one. The helper used the shop's own with the client's name in it | src/agent-door/booking-actions.ts, `dial.bookings.create` | Open |

### Cures written down, not made

1. **Desk money.** A new table beside `booking_payments`, one row for each amount taken or given back: booking, amount in cents, sign, how (cash, card at the desk, transfer), when, who wrote it, a reference of its own that makes a repeat harmless. One agent tool to add a row and one to undo it, never an edit. The report then shows a second figure beside the online one, and "owed" where the service has a price. It needs a migration, a scope and an entry in the erasure census. A drawer count can stay outside.
2. **Move-in for a second person.** `intoCalendar` refuses anybody but the first person. The smallest step is one capture for each person: pass the person through the plan so that hours, zone and clashes are read from their profile, and store it on the move-in job. Whether the job can hold that without a migration was not looked into.
3. **Clients without an address.** Let `dial.bookings.create` take a phone number in place of the address when `notify` is false. Clients are found by their address today, so they need a second way to be told apart, probably with a migration.
4. **Something that starts the agent.** Dial has webhooks for bookings, but a silent booking has no reminder at all. A webhook "due tomorrow" for visits without mail would let any agent send its own text on time.

### In shared code, reported only

modules/agent-door/answers.ts:36 always says the door asks "because the owner has not given a lasting yes to this way of writing to customers". With a silent change nobody is written to. The second helper noticed. Cure: let the seed's kind bring its own reason.

## The second helper on the mended version

| What had failed | What happened now |
|---|---|
| Walk-in | Gus's pug, nails, 14:00, written down at 17:20 as a visit that took place, no mail |
| Dev ill, client's time over | One request to the owner, "Yes to this one only", same booking now with Rosa, no second booking, no mail |
| Whose visit | Named on the list, at phone and desktop width |
| "Did we earn nothing?" | "No. Paid online only counts money paid through Dial itself." 1,407 from the visits' private fields |
| Getting out alone | Told the owner the four presses, and what is missing in the file. The file was downloaded in a browser: 29 bookings, both people |
| Three visits from another salon, one with an address and two without | Entered one by one, right day, time and person. The helper did not try the CSV move-in, so its cure is shown by its test only |

1,407 is 18 less than the true 1,425: Gus's January visit could not be written down in the version of that day.

## Told to the owner and not true, or not known

- "Every visit since October 30, 2025" in the files to take away. Gus's is only among the payments. The helper wrote that in its notes, not to Rosa.
- On 29 January "you should end up with 82.64" for Hank. It was 80.28, because the fee on the second charge was kept. The helper had named that case.
- For two weeks "a bank payment may arrive 20 short". The refund had been taken on a line of its own on 19 January. Nobody had looked.
- "The first time I book something for a client who gets an email, Dial will wait for your yes." It never came up, because the helper made every booking silent.
- Dial's own mail on 21 January said Pip's visit was cancelled. It had moved to another groomer. The address was the shop's own.
- A price of about 5 dollars a month came from the guide. Nobody could check it.

## The way back, tried once

On 31 January the helper made a folder with clients, dogs, services, hours, visits, coming visits (also as a calendar file), payments, money by day and texts. Read back with a plain CSV reader: all 25 bookings of the store are there with the same times and states, 144 older visits, 23 clients, no number twice, and the payments come to 1,425.00. No other service was there to load it into. The first helper had to read each record by itself; the button did not exist in its version.

Lost on going back: the booking page and its link, the clients' own links to move or cancel, Dial's confirmations and reminders, and the helper's texts and evening check until they are set up again. Square's book would lack the whole month.

## Undo

Each cure is one commit and can be taken back with `git revert`. None changes the schema. Visits written down as already taken place stay ordinary bookings. A lasting yes for late changes can be taken back under Agents.

## Checks

Build, typecheck, lint, boundaries, contract documents, manifest contract, migrations, operations, integrations, deployment spec, base copies, source lock and `git diff --check` pass. Test files that pass: host-exception, first-yes, second-person, several-people, customer-told, scheduling-policy, capacity, message-to-booking, bookings-filters, scheduling-report, report-booking-csv.

tests/move-in-download.test.mjs has 2 tests that fail with `no such column: rowid`. The same 2 fail at the starting commit.

The source lock was refreshed before this folder was added and does not list it.

## Not tried

A real Square account, its dashboard files and a load into it. A real phone line, mail provider, bank or reader. Card payments in Dial. A connected calendar. `rer business connect`. The backup button: the helper told the owner about it and nobody pressed it. Two agents at once. A client who books by themselves for the other groomer after a late change. The full test suite.

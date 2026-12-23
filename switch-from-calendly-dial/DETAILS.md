# A month after leaving Calendly for Dial

An invented Spanish teacher, Harbor Lane Spanish, with invented pupils and example.com addresses. One company shows ways it can go, not a rate.

## How it was set up

- Dial ran as the production build in the local Worker runtime, on its own database, with a clock set to January 2027.
- Calendly, Stripe, SendGrid and the bank were stand-ins at the network edge. Dial's own code had no mocks.
- The company's helper was a fresh agent. It had a sheet of facts, fifty old mails, a read-only Calendly token, Dial's public address and the owner's sentences.
- The public repository address led to this branch, so the helper read the cured guides and not the released ones.
- Dial's guides connect a helper through the Business page. A key made by the owner is being built elsewhere, so a small local command called Dial's own tools as the owner instead. That is the one step no real company has today. Dial's rules for approval therefore did not get a full trial.
- Customers and owner used a real Chrome at phone and desktop width.
- The first helper was stopped by hand after the first answer (2 January, before the move). A new helper took over from its written notes and did the rest of the month. A third one repeated the move on a clean copy.

## What the old service was built from

calendly.com and developer.calendly.com could not be reached. The shapes, limits and gaps come from two published type packages (`@alexh-r/calendly-sdk`, `@kashew/calendly-v2-sdk`) and from search excerpts of the public pages.

Assumed, not read:

- the words on the page of a lesson type that is turned off
- the page of a type that is on but has no hours ("No times available", with its description)
- that a link to move a lesson offers nothing once the hours are gone
- that a Zoom join link carries its passcode
- what stays after a downgrade from Standard, and that no old link can forward

## The month

"Old card" was taken before the move, or for one lesson on 2 January, by Calendly through the owner's Stripe account. "Dial card" was taken by Dial.

| Week | Lessons | Worth | By hand | Dial card | Old card | Expected by hand beforehand | Helper told the owner | Bank payout |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 4 to 8 January | 15 | 840 | 60 | 105 | 675 | same | same | 133.71 |
| 11 to 15 January | 10 | 575 | 110 | 60 | 405 | same | same | -2.04 |
| 18 to 22 January | 10 | 510 | 60 | 80 | 370 | same | same | 75.03 |
| 25 to 29 January | 7 | 415 | 60 | 60 | 295 | same | same | 57.96 |
| Month | 42 | 2,340 | 290 | 305 | 1,745 | same | same | 264.66 |

Week 2 counts Ben, who did not come and paid. The expected table counts lessons held, so it says 9 there and 41 for the month.

Money through Dial: 400.00 charged, 95.00 refunded (Uma 60.00, the owner's own test 35.00), 14.02 in fees, so 290.98 paid out. The bank shows 264.66 because the owner's refund to Priya (60.00) and one Calendly payment (33.68 after its fee) went through the same Stripe account.

## The last count

A fresh agent saw only the stores and the stand-ins' records.

- **Missed: none.** All 51 seats had a reminder with the right time.
- **Doubled: none.** No overlap, no lesson charged twice, no contradicting mail.
- **Lost through the move: none.** 18, 28 and 29 January stayed empty.
- **Money still owed from before the move: 130.** Tess's 95 and Farid's 35 were for lessons cancelled in December, and Stripe shows no refund. The helper named both on 2 January and asked the owner to look. The owner answered that the money had gone back. The helper repeated that and said it could not see it. Five older cancellations, 345 in all, look the same; the helper marked them "look in Stripe".
- It could not tell whether Hugo and Oskar really paid by hand, or who came in week 4, because nobody recorded it.
- For about 28 hours Priya's cancelled lesson still stood in Dial, until the helper freed it. She was sent nothing wrong.
- It found one stand-in fault: the payment reference on Jonah's booking of 21 January is not the one in Stripe. That is a fault of the test data.

## What was tried

| Event | How it went |
| --- | --- |
| Old links in week 3 | Zane and Farid pressed links from old mails, saw "No times available" and the new address, and booked and paid in Dial. |
| Move by the pupil | Viktor moved himself from 14 to 15 January with the link in his mail. |
| Move by the owner | Aoife from 25 to 26 January. Before the cures this failed twice. |
| Holiday, 28 and 29 January | Hugo, Rosa and Theo were moved first, then the days were closed. |
| Refund | Priya 60 in Stripe (old card); Uma 60 by Dial itself after she cancelled in time. |
| No-show | Ben, 11 January, marked, no money back. |
| Way out | Nine lessons to come, 26 pupils, 175 lessons since 2024, payments, hours and questions as CSV, ICS and JSON. |

The way out was checked by a second program and by Dial's own reader. No real other service, spreadsheet or calendar app opened the files.

## Told to the owner and not true

- 2 January: that nothing could be done for people who press an old link. Corrected in week 1, after the guide was cured.
- 11 January: that moving Aoife in Dial would work. It failed at the setup page and then with "Calendar availability is temporarily unavailable." Both causes are mended.
- 15 January: that 57.96 was paid out to the bank. The payout was -2.04, because Priya's refund went through the same account. The helper did warn that Stripe mixes the two.

## What the third helper found on the clean copy

It opened four paid lessons and two private ones in two sittings. After that a booking and payment, an old link, the price on the page, an owner's move and two catch-ups all worked. It also found:

- Nothing told an agent that a paid lesson could not be paid yet. Mended.
- An agent could put a price on a group event whose seats nobody can pay. Mended.
- The advice after a move sent people who only declined news to a stop that also ends their lesson mail. Mended.
- "Release" was the described choice for a lesson that the owner had already moved in Dial, and would have cancelled the new time. Mended in the words, not blocked.

## Written down and not mended

- `src/agent-door/booking-actions.ts:119-133`: an agent cannot cancel or move a paid or moved-in lesson, so the owner does each one by hand, in both services. Smallest cure: let the owner's yes cover one named booking.
- No agent tool makes a refund, and none shows live or test mode of Stripe.
- `src/core/features/payments/routes.ts:52`: a group event cannot be paid by card, so the circle stayed in Calendly and so did its price. The cure is a feature.
- `src/core/features/move-in/map-events.ts`: groups are skipped although Dial has free ones.
- A booking cancelled in Calendly but still paid is not in the move report. Smallest cure: list them as "look in Stripe".
- `src/core/features/availability/your-hours.ts:12,84`: saving a closed day on a new Dial also creates Monday to Friday, 9 to 5, without saying so.
- `dial.move_in.status` gives a closing date for Calendly that ignores what stays there, and is never clear while an unused draft or an unconnected Google Calendar remains.
- `dial.move_in.preview` shows a settled difference as open until the catch-up is applied.
- `docs/overview.md:42-46` says Dial has no groups, guests, approvals or polls. Tools for all four exist.
- `README.md:44,49,64` names an older release and an older rer than the package pins.
- `AGENTS.md:20,35,52` links to skills that are not in the repository.
- The move-in tests fail as committed on "no such column: rowid". That is being mended elsewhere; here they were run with that line worked around and put back.
- Two children on one address show as one client.
- `dial.clients.stop` ends lesson mail and bookings too. There is no "no news" mark.

## What was sent

148 mails reached the stand-ins.

| From | Mail | Pupils | Owner |
| --- | --- | --- | --- |
| Calendly | Confirmation or change | 2 | |
| Calendly | Reminder | 44 | |
| Calendly | Cancellation | 5 | |
| Dial | Confirmation or new booking | 7 | 9 |
| Dial | Receipt | 7 | 9 |
| Dial | Reminder | 16 | 16 |
| Dial | New time | 5 | 5 |
| Dial | Cancellation | 1 | 3 |
| The owner's own mailbox | New link | 19 | |

Each moved pupil had one mail from Dial with the new time and one from Calendly that named it again. Mateo and Tess had no news.

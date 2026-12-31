# Changelog

## 0.5.39 — 2026-12-31

We’re releasing this fix now because one local booking showed “Email Sent” twice even though Dial never called a mail provider.

**Both attempts now show “Not sent · This copy sends no email.”** Dial marks newly suppressed booking emails and reminders as `suppressed` in booking and delivery records and in agent tools. You can’t retry those attempts. Older successes without that marker remain ambiguous.

**Keep another way for clients to reach you that someone checks.** This update sets up no sender. Neither a queued message nor a provider’s acceptance proves arrival. Dial does not monitor replies to booking emails. Check replies separately and answer clients at their own addresses.

**Editing booking questions with a keyboard.** If a blank question prevents you from closing Advanced settings, the warning now appears above the first blank question. The field stays in view as you tab back to it.

**Before updating**, follow [Updating](https://github.com/just-every/run-dial/blob/v0.5.39/docs/updating.md) and each intervening release. Pause writes, agents and desk invoicing. Settle requests, moves and undos. Drain queued mail. Look up or cancel bookings with unconfirmed invoices. Reconcile pending invoices, voids, cancelled visits and refunds at Stripe. Stop dev or preview. Save and verify a fresh private backup, including the latest appointments, services and hours. Preserve settings, files, source and local changes separately. Stop if backup fails. No migration or dependency change.

**Keep restored copies isolated.** Remote restore is unavailable. Use an empty migrated destination. Keep requests, probes and writers off through import and retain the completed import record. With retained company setup, even a readiness probe can start the Worker, recreate deleted services under new published IDs or publish drafts. Before reopening, privately check the actual Worker through restart against the archive for IDs, deletions, draft visibility, old links and availability. Reconcile any previously changed copy separately.

**To return to signed 0.5.38**, repeat the pause, reconciliation and verified backup on 0.5.39. Switch only the source to [0.5.38](https://github.com/just-every/run-dial/releases/tag/v0.5.38) with its own `sources.lock.json` on the same current store and settings. Stay paused. The false “Email Sent” label and the keyboard focus problem return. Preserve existing bindings. Changing source cannot remove a bound secret. Removal needs separate authorization. Keep all later records. Never restore an older backup over them, repeat setup or replay a booking, message or payment to discover its outcome.

## 0.5.38 — 2026-12-31

**Keep another monitored way for clients to reach you.** This update does not set up a sender, deploy a secret or prove webhook verification, receipt or delivery. Queued mail does not prove arrival. Dial does not read replies to booking emails. Check replies separately and answer clients directly at their own addresses.

**Standalone Resend settings.** With `MAIL_PROVIDER=resend`, Dial expects `MAIL_FROM`, `MAIL_API_KEY` and `MAIL_WEBHOOK_KEY`. The standalone deployment plan now accepts the last of these as an optional secret under the same name. Keep both keys private. If you omit it on a fresh install, it stays unbound. An existing secret is retained. Provider defaults, the managed plan and app behaviour are unchanged.

**Choose your checkout.** The default command follows `main`, which can include unreleased changes. For a published version, choose the tag marked **Latest** on [Dial’s releases page](https://github.com/just-every/run-dial/releases) or a specific older tag. The guide uses v0.5.0 as a historical example. Read the rer, Node and pnpm pins in that checkout’s `package.json`. Keep the local `RER_OPEN` link private. Dev and demo suppress mail.

**Before updating**, follow [Updating](https://github.com/just-every/run-dial/blob/v0.5.38/docs/updating.md) and each intervening release. Pause writes, agents and desk invoicing. Settle requests, moves and undos. Drain queued mail. Look up or cancel bookings with unconfirmed invoices. Reconcile pending invoices, voids, cancelled visits and refunds at Stripe. Stop dev or preview. Save and verify a fresh private backup, including the latest appointments, services and hours. Preserve settings, files, source and local changes separately. Stop if backup fails. No migration or dependency change.

**Keep restored copies isolated.** Remote restore is unavailable. Use an empty migrated destination. Keep requests, probes and writers off through import and retain the completed import record. With retained company setup, even a readiness probe can start the Worker, recreate deleted services under new published IDs or publish drafts. Before reopening, privately check the actual Worker through restart against the archive for IDs, deletions, draft visibility, old links and availability. Reconcile any previously changed copy separately.

**To return to signed 0.5.37**, repeat the pause, reconciliation and verified backup on 0.5.38. Switch only the source to [0.5.37](https://github.com/just-every/run-dial/releases/tag/v0.5.37) with its own `sources.lock.json` on the same current store and settings. Stay paused. The old standalone plan omits the input. A source rollback cannot remove a bound secret. Removal needs separate authorization. Ignore the old guide’s stale release and rer numbers and use that checkout’s pins. Keep all later records. Never restore an older backup over them or replay a booking, message or payment to discover its outcome.

## 0.5.37 — 2026-12-28

**Back up after company setup.** Dial can now export your profile, services and hours before your first booking and include appointments as you take them. Setup keeps a record of which rows it wrote. That record stays with the installation. An unknown application table still stops export and restore.

**Before updating**, pause new work, including agent work and desk invoicing. Settle waiting requests, finish moves and undos, wait for queued mail and follow the [invoice and refund checks](#0534--2026-12-27). Stop dev or preview. Follow [Updating](docs/updating.md) and use a fresh filename for each backup.

**If local export on 0.5.36 stopped with `archive-unclassified-schema` after company setup, you have no backup from that attempt.** Keep the stopped original intact. Make a private copy including the full current local store, files, settings and source. On the copy, use signed 0.5.37 with its source lock, preserving your changes. Without resetting or repeating setup, run `rer export --output exports/dial-before-update.rer`. Verify the archive, including your hours, services and the latest booking with its time and answers. Keep it privately. If you cannot verify it, stop before updating. Never delete an unfamiliar table to get past a refusal.

There is no migration or change to the rer version. The backup check used a fictional business locally. It does not establish hosted behaviour or email delivery. Keep a second way for clients to reach you that someone checks. Queued mail does not prove arrival. Dial does not read replies to booking emails. Check replies separately and answer clients directly at the address in their message.

**To return to 0.5.36**, pause and settle work as above while still on 0.5.37. Look up or cancel bookings with unconfirmed invoices. Check pending and voiding invoices, cancelled visits and refunds in Stripe. Secure a new, verified 0.5.37 backup first. Switch only the code to signed 0.5.36 with its own `sources.lock.json` on the same current store. Stay paused. The backup refusal returns on affected installations. Keep all later records. Never restore an older backup or import over them, or replay a booking, message or payment to find out whether it worked.

## 0.5.36 — 2026-12-27

A practice that moves its calendars to Dial can now hear from clients on managed mail, and clients read what a cancellation gives back before they confirm it.

**Writing to the host**

- **Contact the host works on managed mail.** Before, it answered 503 and kept nothing. Now Dial queues one email to the owner and, when a colleague has the visit and an address in Dial, one to that colleague. A retry or a double press sends no second one.
- **At any time.** The client can write from the booking page for as long as its link works: also when no time fits, when the times cannot be read, after a cancellation and once the visit has begun. On a return visit the page says when they last wrote, or that the message may not have arrived.
- **Writing there and replying to an email are two different things.** Dial never reads replies. Emails with the booking link now tell the client to write from the booking page.
- **Answer the client directly.** On managed mail, a reply to the message you receive does not reach them. Write to the address it names, or phone.
- **Keep a second way to reach you** that somebody checks, such as a phone number or a mailbox, and put it where clients see it. Send one message from a booking page of your own and see that it arrives. “Queued” and “You wrote to the host” do not prove that it reached your inbox. A reply to a booking email takes another way: if you count on replies, test one separately.

**When an agent asks to email a client**

- The request shows the same line about where to write that the client gets, in a booking, a move and a cancellation. In your own mail texts too, it is there whenever they carry the booking link.
- **The client's private links are not shown to you.** The request has “[their private link]” and “[their private calendar link]” in their place, now in the subject as well. The email has the real links.

**Cancelling**

- Before a client cancels, the page says whether the visit goes back to their package, membership, gift certificate or coupon. Afterwards the page and the cancellation email say whether it did.
- **If the free window closes while the page is open, nothing is cancelled.** Dial shows the new terms for the credit or the card refund, and the client decides again.
- An agent cannot cancel a visit with a payment or a credit in Dial. The client does it from the booking page, or you do it in Dial.
- **A page opened before the update does not have this protection.** Reload it before cancelling.

**Moving calendars in**

- The request to move a book in lists the service and time of up to ten coming visits that Dial will not hold, and how many there are. It also says that visits arrive in steps after your yes. Your agent can tell you whose they are.
- The guide says how several people from one old account move in with one yes, and what Acuity does not hand over: weekly hours and what the desk wrote in notes.
- Looking at a second old account too early now gives the true reason: the move before it is not finished.
- **Moving a moved-in visit in Dial starts Dial's emails and reminders for it.** The page says so first, so that the client does not get reminders from both services.
- To go back, the guide now says what to save, how to give coupons back to the old packages, and to undo the moves last.

**Smaller things**

- The install guide no longer says that separate installer access simply stays on when the Business's access stops. Those grants stay, but each call still needs a current company policy, and they can stop working after the last one expires.
- The booking page shows where the visit takes place. The front page of several people carries the business name from the payment settings.
- A code that does not fit says that it belongs to one appointment type with one person. The coupon form says that you pass the code on yourself, and the invoice form that no reminder follows.
- The overview shows who is signed in.

**Before updating**, settle waiting requests, let queued mail go out, finish every move and undo, and back up. Keep the [0.5.34 move and payment checks](#0534--2026-12-27). There is no migration, setting or new permission.

Still to watch:

- **Never restore an old import after you erased a person.** The saved file can still name them.
- Check each cancelled visit that had an invoice in Stripe. If you gave the money back in another way, Dial still refunds it at Stripe. A client who cancels a visit that you booked yourself and invoiced gets nothing back by itself: decide and refund it by hand.
- The first reminder can come after a 24-hour limit for free cancellation has passed.
- A booking that still waits for your approval has no way to write to the host.

Tried on the built local Worker with an invented practice and stand-ins for the managed mail service and Stripe. What a request shows was compared with the email for bookings, moves and cancellations. The words about a coupon in a cancellation email were checked only for cancellations made in Dial itself, not through an agent. The mail stand-in accepted the messages. No real email was sent, so delivery to an inbox is not promised. No hosted installation or real Acuity or Stripe account was used.

To undo, [restore signed 0.5.35 on the same store](src/agent-door/README.md#go-back-to-0535).

## 0.5.35 — 2026-12-27

**Save a second event type with the same name.** Dial suggests an address from the name. If that address is taken, stay on the form. Dial keeps your edits, opens **More options** and puts the cursor in **Slug**. Change just that part of the address, for example from `consultation` to `consultation-evening`, and press **Save changes**. You get a second draft. The first event type stays as it was.

**Unsure whether an earlier save worked?** Check **Event types** in another tab before trying again. If the draft is there, open it and continue there.

On the built local Worker, saving a new event type with the same slug as the first used to give 503. It now gives 409 (`event_slug_taken`), and correcting the slug saved the second draft without changing the first. Hosted D1 is unverified. This fix covers creation only. Booking is unchanged.

The operator keyboard test now waits for focus to return to the **Hours** row when the sheet closes.

**Before updating**, settle waiting requests and back up. Keep the [0.5.34 move and payment checks](#0534--2026-12-27). There is no migration, setting or new permission.

To undo, [restore signed 0.5.34 on the same store](src/agent-door/README.md#go-back-to-0534).

## 0.5.34 — 2026-12-27

Moving a full appointment book in says more and asks less. It was tried with a barber shop's book of 160 coming visits for three chairs, 67 of them without an email address.

**Moving in**

- **Who stays behind.** The preview, the saved plan and the status name the client of each visit that Dial does not hold or that arrives changed, and everybody in a group. Before, they named only the service. A visit that Dial holds on a colleague's calendar names nobody, because its client stands with that booking.
- **Nothing new, nothing to ask.** Under **Ask first**, a later copy of the old book that brings in no booking, no event type and no payment goes in without a request. Each difference it finds is still asked by itself.
- **Payments are always asked about.** A copy that would write a payment on a visit already here waits for a yes. The request now also counts visits whose difference you had already settled; 0.5.33 left those out.
- The refusal for a second person's old account says that an agent can move it in.

**What the owner is asked**

- Visit times in a request about a moved visit are in the host's own time, with the day of the week.
- A request to save an event's mail words shows them as a client reads them. Words that cannot be saved are refused before you are asked.

The guides say what counts as edited when a move is undone, and when no lasting yes is offered.

**Before updating**, settle every request that waits for a yes and back up. Look at each cancelled visit that had an invoice: it must be void in Stripe, or its payment refunded once. **If a move seemed to fail at its last step**, read its status. “Completed” means that everything is in, so do not take it out for that. There is no migration, setting or new permission.

**After updating**, list the agent's tools again: descriptions and answers changed.

Still open: Dial does not know of money you gave back outside Stripe. If you then cancel the visit in Dial, it refunds the payment at Stripe too. An invoice that was already sent keeps its price when you change the price later. After an undo, a visit that followed a change at the old scheduler stays, and the same files are then refused.

Tried locally with invented visits, invented exports and simulated Stripe answers. No real Square or Calendly export, Stripe account, mailbox or hosted installation was used.

To undo, [restore 0.5.33 on the same store](src/agent-door/README.md#go-back-to-0533).

## 0.5.33 — 2026-12-25

Moving from Calendly to Dial and back is safer for a company with several people, and what Dial says about money matches what Stripe holds.

**Money**

- **An invoice whose answer was lost is looked up at Stripe.** Dial used to call it failed while the client could still pay it, and a cancellation left it open. Now the booking page offers **Look it up at Stripe and send it**, a repeat makes no second invoice, and a cancellation withdraws what it finds. If the client paid first, Dial refunds it. While Stripe cannot be read, the invoice stays unconfirmed.
- **The desk sends the price it shows.** When the price changed since the page was opened, nothing is sent and Dial shows the new one.
- **Cancellation letters say what happened.** A refund is called done, and an invoice withdrawn, only once Stripe has confirmed it.
- **A refund without a cancellation reaches the client by email.** Before, it was silent.
- **Your own mail texts keep the payment lines.** Dial adds what was paid, the balance and the refund rule below your words.
- **Paid at the old service after the move.** A later capture now writes that payment on the visit, so it is not billed again. A payment that names no amount says so.
- **Money taken at the desk.** An agent is told when an open Dial invoice could still be paid too, and the list says whose visit each payment was for.

**Moving in and back**

- Colleagues whose old accounts share an event type or a visit can both move in. Later visits go to the person whose account they come from.
- A move with about 200 visits or more no longer says that its last step was refused, and one yes takes a large move back out completely.
- An undo leaves an event type that you gave a price, payment terms, a team or a workflow since the move, and names it. Catch-ups come out newest first.
- To go back, the guide now takes out your bookable hours and leaves the event types on, so clients keep a link that works.
- The day to close the old scheduler also counts classes and other visits that Dial does not hold.
- Answers to choice questions arrive in the client's words.

**Clients and people**

- When no new time is free, a client can write to the host from the booking page. The message goes to the person they will see, but no longer to somebody who has left.
- A shared page works when the free person is in another time zone.
- A client with an old booking link is told to ask for a new one, not to book again.
- **Rest reminders** holds back the reminders of a visit that is off but has no new time yet. Moving the visit starts them again.

**Before updating**, settle every request that waits for a yes, note each booking whose invoice ended in an error, and back up. There is no migration, setting or new permission. If you changed `deploy/wrangler.template.toml`, carry your changes over to its new name, `deploy/wrangler.toml.template`.

**After updating**, list the agent's tools again: `dial.bookings.rest_reminders` is new, and descriptions and answers changed. Look up each unconfirmed invoice from its booking page. Dial by itself withdraws the ones of cancelled visits and refunds what was paid on them. Take sums and refund rules out of your own mail texts, because Dial now adds them.

For people who work on the source: the approval booking tests no longer run behind wrangler's dev proxy, which could answer a POST with a 500 that Dial never saw.

Tried locally with invented visits, invented exports and simulated Stripe answers. No real export, Stripe account, mailbox or hosted installation was used.

To undo, [restore 0.5.32 on the same store](src/agent-door/README.md#go-back-to-0532). Look up unconfirmed invoices and finish every undo first, because 0.5.32 can do neither.

## 0.5.32 — 2026-12-24

When you take back a lasting yes, it now stays taken back, also when an earlier yes was still on its way. The Agents page and the answers agents read now say that company policy can decide the next one.

- **What went wrong.** Two requests of one kind each got **Yes, to this and later ones**. If you took the permission back while the earlier one was still running, it could return when that one finished. Agents could then book, move or cancel and email clients without asking. This affects 0.5.24 to 0.5.31.
- **What happens now.** The action you already said yes to still goes ahead once. It brings no lasting yes back. A lasting yes that you give afterwards counts as before.
- **What decides the next one.** It asks you again, unless company policy or a newer lasting yes decides it. A rule that names **Sending outside the company** and allows it lets the next one go without asking.
- **Late changes without mail.** A move or cancellation after the client’s time limit that emails nobody is not held by **Sending outside the company**. Set **Running services** to **Ask first** as well to be asked about each one.

**Before updating**, set both to **Ask first**, keep any stricter rule, and wait until every request you answered shows an outcome. Settle waiting requests and back up. There is no migration, setting or new permission.

**Before agents go on**, look under **Goes out without asking you** on `/agents`. The update does not take back a permission that already returned. Take back what should not stand, check the visits agents booked, moved or cancelled, and only then change the policy. The [full list](src/agent-door/README.md#after-a-lasting-yes-is-taken-back) is in the agent guide.

**Take back** cancels nothing. Visits stay as they are, and queued mail and reminders still go. Cancel an unwanted visit in Dial.

To undo, [restore 0.5.31 on the same store](src/agent-door/README.md#go-back-to-0531). A permission you took back can return there, so keep both on **Ask first**.

## 0.5.31 — 2026-12-24

A visit you invoiced in Dial no longer comes back to your agent as a fresh bill. Moving the visit keeps its **Visit reference**. The desk and the agent can use it to find the same bill.

- **An invoice already exists.** Your agent sees its amount, currency, tax, confirmed refunds and what to check next. An issued invoice may still be unpaid. Even a failed attempt, a void or a refund stays out of new bills. Check what happened in Stripe with the owner.
- **The desk checks again when you submit.** An old form cannot issue a full invoice for a visit with a desk receipt, an upfront payment, a deposit, a redeemed credit or a booking brought in from another service. Check the original balance or credit. A desk receipt leaves a Stripe invoice or balance link open.
- **A reply went missing.** Look in Stripe first. A repeat returns the issued invoice without mailing it again. Only the original draft can resume, less than 23 hours after it started, if its details still match and the visit is still eligible. Leave an older or incomplete attempt for manual review.

**Before updating**, pause desk invoices and agent handovers, settle waiting requests and back up. No migration or new permission is needed. List the tools again after updating.

**Before billing resumes**, [reconcile earlier bills](src/agent-door/README.md#reconcile-earlier-bills). Older versions could hand over even a paid invoice as a new bill. Compare Dial, Stripe, desk receipts and outside bills with the owner. Resolve duplicates and any overpayment first. This update sends nothing and corrects no old bill.

**Before each new bill**, look up the reference in every system you use for billing. Dial cannot see what another system sent or collected. A visit with no payment in an old export can still appear in `bills` under its usual reference. Hold every one named in `movedIn`, including a bill handed over in person, until the owner checks the old service and its processor.

Tried locally with invented visits, imports and simulated Stripe responses. No live payment, delivery or outside billing system was tested. The import limits of 0.5.30 still apply.

To undo, [restore 0.5.30 on the same store](src/agent-door/README.md#go-back-to-0530). Its agent can offer invoiced visits again and its desk can issue a second bill. Keep billing paused until someone checks each visit.

## 0.5.30 — 2026-12-24

After a move from another calendar, an agent can see which visits may already have been paid, and what is still open, before anybody is billed a second time.

- **What came in and what is open.** For each attended visit with money from the old booking service or the desk, `dial.bookings.to_bill` compares that money with the price you gave: settled, part paid or unknown. A deposit leaves the rest open, and money taken at the desk since is counted.
- **Nothing is guessed.** Another currency, an amount that cannot be read, a payment of nothing or more money than the price becomes a question for you. Dial converts nothing.
- **Moved-in visits without a payment on record.** Their bills are named under `movedIn`, because a silent record does not prove that nothing was paid. Your agent asks you to look at the old service first.
- **One reference.** A bill you write yourself for the rest gets the reference that Dial would have used. A repeat, a later copy of the old calendar or a moved visit then names the same bill.
- **Clients without an email address.** When something is still open, Dial names the client and their telephone number, so that the desk can hand the bill over.

What an earlier payment proves: the old service had recorded that amount when its records were saved. It does not prove that this was the whole price, or that the money was not given back since. So `paid_before_move` alone no longer reads as settled.

Before updating, settle every request that waits for a yes and make a backup. There is no migration, and no permission is new: `dial:read` still opens this read. Then list the tools again, because the description and the answer of `dial.bookings.to_bill` changed. Dial bills nobody, sends nothing and stores nothing new.

What you still do by hand:

- Look up each bill under `movedIn` at the old service, or at the Stripe or PayPal account behind it, before it goes out. Keep the answer where you keep the bills, because Dial has no place for it and names the same bill again.
- If bills for moved-in visits went out before this version, read those days again and check them in the same way.
- Decide whether to charge the rest of a part-paid visit, and write that bill yourself.
- Print or hand over the bill of a client without an email address.

Limits:

- Dial reads no payment from a Cal.com or SavvyCal capture, and leaves out a Calendly payment that did not succeed. The templates know only what was written in `paid`.
- Dial does not see a refund or a payment made at the old service after its records were saved.
- An unknown visit stays unknown on every read, also after you decided, until readable money in the price’s currency covers the whole price.
- Money that Dial itself holds, or a package, has no such comparison. Neither has a visit that was missed, cancelled or not yet marked.
- Dial does not know what the billing tool did. That tool has to refuse a reference it already holds. This was not tried with a real one.
- Tried with invented businesses and invented exports on a local installation. No real export, hosted installation, calendar account or Stripe account was used. The limits of 0.5.29 stand.

Known faults that can lose money or a record:

- **A visit that Dial itself invoiced is still handed over as a full bill**, also after the client paid the invoice. This is older than this version. Where you send invoices from Dial, have your agent read `dial.payments.booking_money` for each bill first, and pass on none with an invoice that is `pending` or `succeeded`.
- **The booking page still offers an invoice** for a visit that was paid at the desk, and for a moved-in visit without a payment on record. This is older too. Check before you press it.
- Those of 0.5.29 stand.

To undo, restore signed 0.5.29 on the same store. Nothing is lost, and the two versions read each other’s backups. But 0.5.29 no longer warns that a moved-in visit may have been paid already, so finish those checks first and tell the desk. The [full steps](src/agent-door/README.md#go-back-to-0529) are in the agent guide.

## 0.5.29 — 2026-12-24

A practice whose clients do not all have an email address can run its whole day in Dial, and a host can book a time that was agreed.

- **Clients without an email address.** Give a name and, if you have one, a telephone number. You or your agent can book, move, cancel, mark, bill, find and erase them. Dial never makes up an address and never mails one. It says each time that this client hears nothing, so that somebody tells them. When they give an address later, their history stays with them.
- **Two people with one name stay two.** Dial asks who is meant and shows each one’s number and last visit.
- **No reminders for one client.** Turn them off on the client’s page. Confirmations, moves and cancellations still go. This is not the stop for letters, which keeps its own place.
- **Two visits at one time, on purpose.** Dial still refuses a time that is taken. Once you say that both stand, it books the second beside the first and shows “Double” on both. A visit that already took place beside another can be written down too.
- **Book the time you agreed.** On an event type that is open for requests only, you or your agent can book the hour you agreed with the client, and move it later.
- **Moving in.** A coming visit without an email address now comes along from the old calendar.
- **Coming from far behind.** One [page](docs/updating.md#coming-from-an-older-version) says what each version since 0.5.14 changed by itself, what only the owner can do, what going back costs, and which backup is a way back.

Mended:

- **Create agreed booking** always failed on an event type that is open for requests only, with “Calendar availability is temporarily unavailable”. A busy calendar now refuses and names the clash, and only a calendar that cannot be read says so.
- Somebody who said stop again on a later day kept the first day, so a yes given to another tool in between could outlast the stop. Now the later day holds and is passed on.
- The homepage and its pictures named a few things that Dial does not do, and left out that putting it online needs a Cloudflare account of your own.

Before updating, settle every request that waits for a yes and make a backup. Apply 0119 and 0120. Then list the tools again: `dial.clients.set_email` and `dial.clients.reminders` are new, and descriptions, arguments and answers changed. No permission is new. Both tools need `dial:write`, and `dial:book` now also covers clients without an address, a second visit at one time and agreed times. Look at who holds these two before you update.

What you still do by hand:

- Tell clients without an address about every booking, move and cancellation. Dial tells them nothing.
- Turn off reminders for each client who asked for none at the old service. No export says who did.
- Print or hand over their bills. Dial issues no invoice without an address, because an invoice goes out by email.
- With a connected calendar, book and move agreed visits in Dial yourself. An agent cannot.

Moving in was never tried with a real export, for any of the ways in: Calendly, Cal.com, SavvyCal, and the templates for Acuity, Doodle and others. Each was tried with invented data written from the service’s public documentation. So [compare](docs/importing.md#see-what-would-have-happened) with the old service first, and keep it open until you have seen that everything came along.

Limits:

- The booking page still asks for an email address.
- A moved-in client without an address and without a telephone number becomes one client for each visit. Merge them under **Clients**.
- Moving in still leaves out a coming visit that overlaps another. The report names it, and you can book it beside the other.
- Giving an address later sends nothing about visits already booked, and those get no reminder. The client’s number in your billing system changes with the address.
- The connected tool that keeps your deals is not told about clients without an address.
- A client cannot move an agreed visit with their own link. The page tells them to ask you.
- Not tried: a hosted installation, a real calendar account and a real Stripe account. The limits of 0.5.28 stand, except for the three that this version lifts.

Known faults that can lose money or a record:

- No new one is known. Those of 0.5.28 about another currency and about an installation restored from a backup stand.
- A client without an address whose visit Dial could not take over, because it overlapped another, stands only in the saved copy of the old calendar and cannot be found for erasure. Add an address there, capture again, and erase then.
- A new client without an address whose booking still waits for your yes cannot be found for erasure either. Answer the request first, then erase.

To undo, restore signed 0.5.28 on the same store and keep 0119 and 0120. Nothing is lost, but 0.5.28 cannot book a client without an address, does not say that they hear nothing, and cannot move an agreed visit. First erase whoever asked for it and has no address, and settle the agreed visits to come. The [full steps](src/agent-door/README.md#go-back-to-0528) are in the agent guide.

## 0.5.28 — 2026-12-23

A business takes appointment money in its own currency, and an owner who comes from another calendar can trust what Dial says it would have done with last month’s visits.

- **Your own currency.** An owner chooses one currency for the installation, under **Settings → Stripe payments → Currency**: AED, AUD, CAD, CHF, CZK, DKK, EUR, GBP, HKD, HUF, MXN, NOK, NZD, PLN, RON, SEK, SGD or USD. Prices, deposits, balances, fees, packages, invoices, refunds, pages, mails and reports all say it. US dollars stay the default.
- **A list before the change.** Dial shows which prices, fees and products take the new currency and what stays as agreed. Nothing is converted, and two currencies are never added together.
- **Each person’s own comparison.** With several people, Dial compares one person’s past bookings at a time, by that person’s hours and event types.
- **An honest comparison.** It says which refused visits you could still have entered yourself, says “not known” where the old records do not say, claims nothing for two visits that may belong together, and lists what it does not look at. Someone who only gets no letters counts as bookable, because they are.
- **Visits Dial could not take over.** A coming visit without an email address, or at a time already taken, is looked at again with each later copy of the old calendar.
- **Deposits at the old service.** Such a visit is now named as part paid. Before, any earlier payment counted as the whole price. The templates take what was paid and who did not come.
- **Keep the old calendar, or go back.** The [guide](docs/importing.md#keeping-both) says how to run both side by side, and how to return to the old one.

Mended:

- A card receipt named the first person of the business for a visit to somebody else.
- Closing days for a person without saved hours gave that person Monday to Friday, 9 to 5. Now only the days off are saved.
- Dial offered an invoice for the whole price of a visit that the old booking service had already taken money for.
- A person who stood only in a saved copy of the old calendar came back with the next copy after being erased.
- With many later captures, the first moves dropped out of the switch-over status, and with them the way to undo them.

Everything that 0.5.27 mended holds in every currency: a payment whose time is gone goes back in its own currency, a refunded package ends whichever currency it was sold in, and a request to put up an event type names the currency of each amount. After a change of currency, a client who moves a visit paid in the old one keeps its length, because the two prices cannot be compared. If you skipped 0.5.27, read its entry below first: what to look at once after the update applies to you too.

This was tested with invented businesses and a stand-in for Stripe. Nothing was tried at the real Stripe or with a real export from another booking service, so take one small real payment first, and compare with the old service.

Before updating, settle every request that waits for a yes and make a backup. Apply 0118, the only new migration beside those of 0.5.27. It builds four payment tables again and keeps every row and amount. Then list the tools again: none is new, but descriptions, arguments and answers changed. No permission is new.

What you still do by hand:

- Choose the currency, and check every price after a change. The number stays, so $60.00 becomes €60.00.
- Outside US dollars, include any VAT or GST in your prices.
- Set money limits in your company policy again in the new currency.
- Close the time of a visit that Dial lists as not held.
- When the old calendar goes on beside Dial, give each its own hours or people. Neither sees what the other books.

Limits:

- Stripe Tax, ACH Direct Debit and the QuickBooks export work in US dollars only.
- Currencies without a smaller unit, such as JPY, and with three decimals, such as KWD, are refused.
- The smallest amount per currency was checked against quotes of Stripe’s currency page, not on the page itself. For pounds Dial asks for 0.50, where Stripe is quoted with 0.30. Stripe counts its minimum in the currency of your payout account, so it can refuse a small payment that it converts. Nobody is charged then.
- Still without a place in Dial: a client without an email address, no reminders for one client, and a visit side by side with another.
- An installation restored from a backup takes no later copy of an old calendar that had moved in before. Enter newer visits by hand there.
- The limits of 0.5.27 stand.

Known faults that can lose money or a record:

- Going back to 0.5.27 while a client has a payment page or an unpaid invoice open in another currency: Stripe takes the money, and 0.5.27 books no visit, notes no payment and gives nothing back by itself. Come forward again while Stripe still repeats its message, or refund the payment at Stripe.
- A client without an email address who stands only in a saved copy of the old calendar cannot be found for erasure. Add the address there, capture again, and erase then.

No other fault is known in the new parts that can lose money or a record. The known faults of 0.5.27 stand.

To undo, restore signed 0.5.27 on the same store and keep 0118. **A business that has taken money in a currency other than US dollars should not go back.** 0.5.27 shows and adds up those amounts as dollars, and it cannot refund them, collect their balance, sell anything or change a price. If you must, first settle everything open in that currency on 0.5.28 and change the currency back to US dollars. The [full steps](src/agent-door/README.md#go-back-to-0527) are in the agent guide.

## 0.5.27 — 2026-12-23

- **Update today.** This version only mends: it closes faults in payments for appointments, in who can use a package or gift, and in what people who left still receive. Smaller mends are listed below. There is no migration and nothing new to grant, with one exception: a tool that runs polls with an API key now sees who takes part only if the key may also read bookings (`bookings:read`).
- **Look once, after the update:**
  - in Stripe: payments without a booking, packages paid by bank debit that never became active, and refunded packages still in use;
  - in Settings: each webhook marked “Dial does not know who added this”, and again whenever somebody leaves.
- **Before you remove a person,** add any webhook that a tool still needs again under somebody who stays.
- **What honest clients notice:** who used only an email address to spend a package, membership or gift now needs its code, or one sent by mail. A price or deposit that changed before the client confirmed on the booking page is shown and asked again. A client who moves a paid visit is offered the lengths that cost no more than the price agreed for it, and a free cancellation window that has closed stays closed after a move.

What to do with what you find:

- **A payment without a booking:** refund it in Stripe. Dial does so by itself only for payments that arrive after the update.
- **A package paid by bank debit that never became active:** have Stripe send its event `checkout.session.async_payment_succeeded` again. The package is then active.
- **A refunded package or gift still in use:** have Stripe send its event `charge.refunded` again. The credit then ends, and visits already booked stay.
- When Stripe no longer offers the event, Dial has no button for either. Refund the buyer or issue a coupon in the first case, and cancel what is booked with the credit in the second.
- **A webhook of unknown author:** delete it unless you recognise the address.

What is mended:

- **Payments.** A declined card keeps the time, so the next card can pay for it. A payment whose time can no longer be booked is refunded in full, and the client and the owners are told by mail. Disconnecting Stripe first closes the payments still open and frees their times. A payment that Stripe gives no answer for no longer holds up reminders, mail or calendar work. A refund repeated under the same key with another amount is refused. Stripe’s fee is recorded whichever of its events arrives first.
- **Packages and gifts.** One paid from a bank account becomes active when that payment settles. One whose whole price went back to the buyer ends. A part returned leaves it usable, and you see either beside the credit.
- **People who left.** A webhook ends with the access of the person who added it, and Settings names who added each one. Somebody who gets a handle that was used before starts without a mail address: give `noticeEmail` again.
- **Agents.** A request to put up an event type also states the deposit, fees, packages, your own mail words and the page after booking, and ends when any of what it states changes. A booking’s history names the connected tool that changed it.
- **Calendar and mail.** Calendar notices from Microsoft always find room. A client’s name and the reason of a change stay on one line of a mail.

This was tested with invented businesses and stand-ins for Stripe, mail and calendars, not with real accounts. The review behind these mends did not cover the whole tool: the public booking pages were looked at only where a client pays.

Before updating, settle every request that waits for a yes, because one to put up an event type can end with the update. Then list the tools again: none is new, but descriptions and answers changed. If you set up your Stripe webhook with an old version, compare its events with the list under **Settings → Stripe payments → Set up Stripe for this installation**.

Limits:

- Dial catches up nothing that Stripe reported before the update.
- Credit bought with an address you can no longer reach needs its own code: Dial mails one only to that address, at most once in ten minutes.
- Dial asks Stripe for a missing fee for one hour, ten payments a minute. Look up a later one in Stripe.
- Dial’s page asks again when a price changes. A tool that books without naming the price it showed is not asked.
- Names saved before the update stay as they are. The text of a place and of an answer is mailed as it was typed.
- The limits of 0.5.26 stand.

Known faults:

- A late fee covers a late cancellation, not a late move. If late moves matter to you, set a cut-off for them on the event type.
- A move that a connected tool makes does not count as the client’s own, so the free cancellation window then follows the new time. This was not tried.
- A membership refunded in Stripe goes on until its subscription there ends. End that too.
- An open dispute is not shown beside the package it is about. The credit ends only when the dispute is lost.
- The list of Stripe events in Settings lacks `invoice.payment_failed`. A membership whose renewal failed is then not marked, and ends with its period.
- Lowering a colleague’s role leaves their webhooks on. Delete those that should end.
- Money written down at the desk is kept with the currency and decimals as typed. Read the note once more.
- A request that waits for your yes shows the site of a meeting link, not its full address, and not your cut-offs for changes. Changing these does not end the request.
- In such a request, long words and words over several lines stand first. Read it to the end.
- When calendar notices cannot be renewed a day ahead, Dial already reports the calendar as unhealthy. Check it in Settings.
- The known faults of 0.5.26 stand.

To undo, restore signed 0.5.26 on the same store. No migration has to be kept or removed. What this version closes is open again there, so come back soon. A package that ended stays ended. Removing a person there leaves their webhooks on, so delete these by hand. A payment without a booking is not refunded there, nor after you come forward again. The [full steps](src/agent-door/README.md#go-back-to-0526) are in the agent guide.

## 0.5.26 — 2026-12-23

Dial works together with the other tools of a company: the deals hear of each call by themselves, and a person who said stop anywhere gets no more letters.

- **Calls on the deal.** An owner connects Orbit once, under **Settings → The tool that keeps your deals**. Dial then tells it about each booking, move, cancellation and attendance mark, once and in order. When Orbit is away, for a day or longer, Dial keeps its place and then tells everything it missed. A booking never waits for it.
- **Without a connection** nothing changes and nobody is told anything.
- **One stop for the whole company.** A stop said to another tool holds back Dial’s workflow messages, poll invitations and reminders, and the second nudge to pick a new time, also when they were already queued. The person can still book, and Dial still sends the mail about their own appointments and payments.
- **Agents carry stops.** `dial.stops.read` lists who said stop, since a mark. `dial.stops.take` records up to 1000 stops said elsewhere, with their day and place. Neither can lift one.
- **With the company’s managed mail** nobody has to carry stops: Dial tells the mail service about its own and asks it before each letter.
- **You see it.** Settings lists each stop with its day and place, a held-back letter says why it did not go, and only an owner or admin can lift a stop.
- **A backup without a sign-in.** [Backups and export](docs/backups.md#save-the-hosted-database-without-a-sign-in) says how an agent saves a hosted database before an update, what is not in that file and how to put it back. The commands for a deployed Dial have not been run against one yet. The download in Settings stays the better backup.
- **One stop fewer with the keyboard.** Settings shows **Deliveries** once there is a webhook or a delivery to look at.

Connecting Orbit needs an Orbit newer than 0.4.61, which was not released yet when this version was made. Until yours is new enough, Dial says that it is too old and keeps no connection.

This was tested with invented businesses and stand-ins for Orbit, mail and the mail service, not with real accounts. The ways in from other booking services were not tried with a real export yet, so compare with the old service first.

Before updating, settle every request that waits for a yes. Apply 0116 and 0117, the only new migrations beside those of 0.5.25. Then list the tools again: there are two new ones, and descriptions, instructions and answers changed.

Two permissions are new: `stops:read` and `stops:write`. No agent has them until you grant them, and no grant you gave before gains them.

What you still do by hand:

- Grant the two permissions to the agent that carries stops.
- Connect Orbit in Settings, and connect it again after a restore. A backup leaves the connection out.
- Lift a stop under **Settings → Blocked addresses** when a person says yes again.
- Look at the connection in Settings when it names a problem.
- Erase a person in Orbit as well. Dial cannot do it there.

Limits:

- No tool tells an agent whether Orbit is connected. It has to ask you.
- A call appears on the deal within about two minutes, not at once.
- A blocked domain names nobody, so other tools do not hear of it.
- Dial does not tell the mail service about a teammate’s stop while they are on the team.
- Pipedrive cannot be connected yet.
- The limits of 0.5.25 stand.

Known faults that can lose a record:

- With the company’s managed mail, the mail service can refuse a reminder, and a booking, move or cancellation that you or an agent made, once the person said stop to any tool. They then do not hear of it. Look at the failed deliveries and tell them another way.
- A booking change that Orbit refuses as unreadable is counted in Settings and not sent again. Write it on the deal by hand.
- Orbit keeps a call aside when it does not know the address. Look there for calls without a deal.
- Lifting a stop in Dial does not lift it at the mail service, which goes on refusing letters.

No fault is known in the new parts that can lose money. The known faults of 0.5.25 stand.

To undo, restore signed 0.5.25 on the same store and keep 0116 and 0117. First, on 0.5.26, stop agent work, settle waiting requests, answer erasure requests, keep a copy of the stops and make a backup. 0.5.25 does not know the stops and writes letters to these people again, so turn off workflow messages and send no polls there. It tells Orbit nothing. After you come forward again, the stops hold and Orbit is told everything it missed. The [full steps](src/agent-door/README.md#go-back-to-0525) are in the agent guide.

## 0.5.25 — 2026-12-23

A practice can turn the visits that took place into bills without typing them, and one that leaves another booking service can bring its coming appointments along.

- **From visits to bills.** An agent gives `dial.bookings.to_bill` the days and your prices and gets one ready bill for each visit marked as attended, for Nectar or another billing tool. Every other visit is listed with the reason it has no bill, also one that a package, gift certificate or coupon paid for. The reference is the booking’s, so asking again names the same bill. Dial bills nobody and sends nothing.
- **Money taken at the desk.** An agent can write down that a client paid for a visit in cash, on your own card reader, by bank transfer or another way, and take a wrong note back. `dial.desk_money.list` adds up a day. The note is no card payment: it moves no money, mails nobody and is not in the revenue figures. You see it on the booking’s page.
- **A walk-in.** An agent can record a visit that started without a booking. Nobody is mailed.
- **Somebody is ill.** An agent can move or cancel a visit after the client’s own time to change it has ended, when you decided so. It always waits for your yes, once or lasting.
- **Several people’s calendars.** A move fills the calendar of the person you name. People who each had an account of their own move in one after the other, and single event types of a shared calendar can go to somebody else. Before the yes you see what each person gets, and later catch-ups stay with each account.
- **Whose visit it is.** With more than one person, the overview, bookings, calendar, filters and event types name the person.
- **Coming from Calendly.** A phone question comes over as one. A paid event type and a payment already taken are named. Meetings with a passcode no longer stop the download. The guide keeps the links in old mails useful.
- **Coming from Acuity or another service with a CSV export.** The templates take a later capture, so the last changes come along, and carry the time kept free around a booking. The guide says how to split an account of several people and what to do with half-used packages.
- **Taking your bookings along.** The Bookings page offers the bookings you filtered as a CSV file, with the person, the client’s phone and whether they came.
- **Packages and gift certificates.** Sales are in the report, the reconciliation and the payments file. The buyer reads on the page that the payment went through, and Stripe is asked to mail a receipt. A backup takes packages and coupons along with what is left on them.
- **Prices.** The booking page shows the price where a client picks a time, and on a phone also the description and place. An agent is told whether Stripe is connected, and when a priced event cannot take a card yet.
- **What happened outside.** `dial.outside.list` tells an agent, by ids and times alone, who booked, moved, cancelled or bought a package since it last looked, and which of these wait for somebody.

Mended:

- A hosted Dial could not connect Stripe, and accounting, Slack and analytics could not be reached either.
- A Dial that had sold a package or issued a coupon could not make a backup.
- A moved-in booking could not be moved unless a Google Calendar was connected.
- A catch-up asked again about a difference you had already kept. Releasing it then could cancel a booking that you had moved in Dial.
- One booking without an email address made a move refuse every file. It is now named with its time, and the others arrive.
- An agent could price a group event, which nobody could then pay for.
- A visit that a client had moved was listed as a failed delivery.
- The report said “Revenue” for online payments only, so a week paid at the desk read $0.00. It now says “Paid online”.
- The advice for people who asked not to be contacted also stopped the mail about their own bookings.

This was tested with invented businesses and stand-ins for Stripe, mail and the old schedulers, not with real accounts. The ways in from other booking services were not tried with a real export, so compare with the old service first.

Before updating, settle every request that waits for a yes. Apply 0115, the only new migration beside those of 0.5.24. Then list the tools again: there are five new ones, and descriptions, arguments and answers changed.

One permission is new: `dial:desk-money`, to write desk money down and take it back. No agent has it until you grant it, and no grant you gave before gains it. But permissions that agents already hold reach further: `dial:read` also reads the bills, the desk money and the package sales, `dial:book` can record a walk-in, `dial:move-in` can fill any person’s calendar, and `events:read` opens `dial.outside.list`.

What you still do by hand:

- Say your prices and who came, and approve each bill in your billing tool.
- Compare the desk money with the drawer, the card reader and the bank. Dial cannot see them.
- When you leave another service: stop new bookings there, connect Stripe, set prices, refund terms, notice and buffers, press **Finish setup**, issue a coupon for what is left on each old package, and refund old payments where they were paid.
- Write down desk money through an agent. The Bookings page shows it and has no form for it.

Limits:

- Move in on the Settings page fills the first person’s calendar only. For the others, ask an agent.
- An added person’s hours come along only when their time zone in Dial is the old schedule’s.
- The comparison with the old scheduler covers the first person only.
- An agent cannot move or cancel a paid booking, or a moved-in one still to come. You do that on the Bookings page, once setup is finished.
- Dial books only with an email address, a walk-in too.
- Bills leave tax to what you say, and desk money is not in the CSV file.
- Dial mails you nothing about a sold package. The report, the reconciliation and `dial.outside.list` show it. A refund you make for one at Stripe is not taken off the figures, and membership renewals are not in them.
- A backup holds no redemption codes. After a restore the client books with the email address the balance belongs to.
- If a client began to buy a package just before the update, Stripe can refuse when they try again within a day. Nothing is charged then.
- The limits of 0.5.24 stand.

Known faults that can cost money:

- Dial does not know what you billed by hand or under another reference, so such a visit gets a bill again. Look in your billing tool before you approve.
- The CSV templates have no place for what a client already paid at Acuity or another service, so such a visit gets a bill like any other. Compare with the old service before you approve.
- If a client pays at the desk after the bill went out, the bill still asks. Record the payment there too.
- If Dial itself still asks for a balance, a desk note does not stop it, and a client could pay twice. The agent is told. Settle it in Dial.
- Lessons that were paid and cancelled before the move are not in the move report. Look for refunds you still owe at Stripe or PayPal.

Known faults that can lose a booking:

- Appointments an added person keeps in an outside calendar do not block their times, so a time can be booked twice. Enter them as time off.
- A time the move-in report lists as not held stays free in Dial until you close it: group lessons, and clients without an email address.
- A booking made, moved or cancelled at the old service after the last capture is unknown to Dial until you capture again.
- A client who picks a time of a priced event before Stripe is connected is refused at the payment. Connect it before you publish.
- Two people who share one meeting link can have two visitors in one meeting.
- An added person without an address for notices hears nothing from Dial. If nobody tells them, they may not turn up.
- The owner’s Hours page saves everything it shows. A page left open can undo a closure that an agent made meanwhile. Reload it before saving.
- When two calls change the weekly hours of one event at the same moment, the last one wins.
- If company policy answers neither `external` nor `*`, the client hears of an agent’s booking, move or cancellation only if the agent tells them.
- When the mail service gives no clear answer to a send, Dial does not send again.
- A request waiting for a yes holds no time.
- When a day’s cap or booking limit fills while a time is offered on a private link, accepting the offer is refused.

To undo, answer erasure requests, note down the desk money, undo any move you want undone and make a backup, all on 0.5.25. Then restore signed 0.5.24 on the same store and keep 0115. 0.5.24 keeps every booking with its person and keeps the desk money without showing it, but it cannot back up this store. The full order is in [the agent door guide](src/agent-door/README.md#go-back-to-0524).

## 0.5.24 — 2026-12-23

A practice of two can now run its diary with an agent and turn mail to clients on.

- **The owner’s first yes.** The first booking, the first move and the first cancellation by an agent that would email a client each wait for the owner. The owner reads the message as it will go out and says no, yes to this one, or a lasting yes for later ones of that kind. A lasting yes can be taken back on the Agents page. Dial mails the link to those who may answer.
- **A day closed at once.** An agent can close a day or take hours away without waiting. The answer names the visits that already stand in the closed time. Opening time on a public page waits as before.
- **The second person.** A booking goes to another person in one step, and the client gets one email that says who they see now. An added person can get mail about their own bookings at an address you give. An agent can book below an event’s minimum notice on purpose, and the history says so.
- **From a message to one booking.** An agent finds a client by phone number, name or address, and names the message a booking came from. One message makes one booking, also when two agents read it. Answers give the time where the client is and until when they may change it.
- **Phone numbers and front page.** Clients can write a number as people in the business’s country do. A refused detail names its field and what to enter. The front page names the business and links to everyone who can be booked.
- **See what Dial would have done.** Settings, and `dial.move_in.compare` for agents, run past bookings of Calendly or Cal.com through Dial’s rules and show every case beside what the old service did. Nothing is saved, changed or sent.

Mended:

- A client was not told of a cancellation when the agent had booked with `notify: false` and the event had saved words, though the answer said that the mail was queued.
- Handing a booking to another person failed when its saved words used an answer and the new event had no saved words.
- A host’s name was left out of a title that held it only inside another word, such as Pat in “New patient visit”.
- The host’s copy said “Told to the client” when the client’s mail had been stopped or left out.
- The approval text could claim facts that the business’s own saved words do not contain.
- Saving hours for an added person could list the first person’s visits.
- Two closures saved at the same moment could overwrite each other and open a closed day. The later one is now refused with `hours_changed`.
- A message reference used again with another client’s address returned the first client’s booking. It is now refused with `message_used`.
- Repeating a request for a cancelled booking did not say that it is cancelled, or how to book again.

This was tested with invented practices and stand-ins for mail, not with a real mail provider or a real scheduler account. The ways in from other booking services were not tried with a real export, so compare with the old service first.

Before updating, settle every request that waits for a yes. A closure, hours, publish, booking or cancellation that was waiting is refused when the yes comes after the update, and the agent must ask again. Apply 0111 to 0114, the only new migrations beside those of 0.5.23. Then list the tools again.

No permission is new. But permissions that agents already hold reach further: `dial:write` closes days without a yes unless company policy holds the `standard` class, `dial:reschedule` can give a booking to another person, and `dial:move-in` reads the comparison. A company rule that names `external` and says `autonomous` or `review` counts as the owner’s yes for bookings, moves and cancellations alike. A rule for `*` alone does not.

After updating, choose the **Business country** in your host profile if your time zone is shared by several countries, such as Europe/Berlin. Until then clients there must start a phone number with + and the country code. Give each added person an address for their notices.

Limits:

- A connected calendar, Google Meet and the picture belong to the first person only, so appointments the others keep elsewhere do not block their times.
- A rule that names `external` counts as the yes for every client, even if it is limited to known clients or an amount.
- The list of visits in a closed day leaves out one that began the day before and runs past midnight.
- When two agents each ask for a yes for the same message, the second yes is refused.
- A repeat with the same `idempotency_key` returns the first answer. Read the booking for how it is now.
- The comparison covers the last full calendar month unless you name dates, at most 92 days and the first person’s calendar only. What the files do not hold is given as not known. A Calendly capture needs `--since` for it.
- The operator screens cannot add a person or a shared page, and show everyone’s bookings in the first person’s time zone.
- A removed person’s name, title and biography stay stored.

Known faults that can cost money: none known. Known faults that can lose a booking:

- Appointments an added person keeps in an outside calendar do not block their times, so a time can be booked twice. Enter them as time off.
- Two people who share one meeting link can have two visitors in one meeting.
- An added person without an address for notices hears nothing from Dial. If nobody tells them, they may not turn up.
- The owner’s Hours page saves everything it shows. A page left open can undo a closure that an agent made meanwhile. Reload it before saving.
- When two calls change the weekly hours of one event at the same moment, the last one wins.
- A time the move-in report lists as not held stays free in Dial until you close it.
- A booking moved or cancelled in Calendly after the last capture is unknown to Dial until you capture again.
- If company policy answers neither `external` nor `*`, the client hears of an agent’s booking, move or cancellation only if the agent tells them.
- When the mail service gives no clear answer to a send, Dial does not send again.
- A request waiting for a yes holds no time.
- When a day’s cap or booking limit fills while a time is offered on a private link, accepting the offer is refused.

To undo, turn mail off, then restore signed 0.5.23 on the same store and keep 0111 to 0114. 0.5.23 does not know the first yes, so under a rule for `*` it mails clients without asking. The full order is in [the agent door guide](src/agent-door/README.md#go-back-to-0523).

## 0.5.23 — 2026-12-22

One Dial can now hold several people, each with their own page address, time zone, hours, time off, event types and bookings, and a shared page can give each booking to one of those who is free. An agent can set this up, and can move a Calendly account in, keeping the booked times and naming the ones Dial cannot hold. The mail for an agent’s booking, move or cancellation names the person booked, in that person’s time zone, with their place and link, once per change. Dial sends a moved-in booking nothing on its own: not when it is moved in, not when it follows a new time set in Calendly, and not by a reminder rule. No time is sold twice across people, moved-in bookings and the shared page. A move leaves out a time a customer is paying for, has been offered or has asked for in Dial, and says why. A paid time is now booked even if the day filled while the customer was paying. Erasing a customer also removes who their bookings were with.

Moving in was tested with one invented clinic, not with a real export, so compare with the old scheduler first. Keep the old scheduler open until its last moved-in booking has passed, because its change and cancel links and reminders stay with it. The mail was tested with stand-ins, not with a real mail provider.

Before updating, check which agents hold `dial:write`. It now also lets them add and remove people and shared pages, counted under the `live` and `external` classes of company policy. Moving in needs a new grant, `dial:move-in`. Apply 0110, the only new migration beside those of 0.5.22. Then list the tools again: there are twelve new tools, and many now take `person`. With one person nothing changes. With several, a call that needs a person and names none is refused with `person_required`. To move in, preview, prepare and apply, then follow the order in `dial.move_in.status`. Move in before publishing paid event types. A yes to apply can come days later, so capture Calendly again before publishing.

Limits:

- A connected calendar, Google Meet and the picture belong to the first person only, so appointments the others keep elsewhere do not block their times.
- Two people must not share one meeting link.
- The operator screens cannot add a person or a shared page, and show everyone’s bookings in the first person’s time zone.
- Added people get no sign-in and no mail of their own. Copies meant for the host go to the operators.
- A move fills the first person’s calendar only. One agent call carries up to 1 MiB of files.
- No tool hands a booking to another person, and API credentials and webhooks cannot be limited to an added person.
- A shared page takes no payment, approval, guests or group seats, has no embed or weighting, and agents cannot book through it.
- Mail that asks for or answers a booking approval names no person and shows UTC. With saved custom wording, a confirmation may give the time only in the customer’s zone.
- A removed person’s name, title and biography stay stored.
- A day can end over its daily cap or booking limits, by as many checkouts as were open: payment for a held time does not check them again, and checkouts in progress do not count toward them.

Known faults that can cost money: none known. Known faults that can lose a booking:

- Appointments an added person keeps in an outside calendar do not block their times, so a time can be booked twice. Enter them as time off.
- Two people who share one meeting link can have two visitors in one meeting.
- An added person hears nothing from Dial about their own bookings. If the operators do not pass it on, the person may not turn up.
- A time the move-in report lists as not held stays free in Dial until you close it.
- A booking moved or cancelled in Calendly after the last capture is unknown to Dial until you capture again.
- While `external` is unanswered, the customer hears of an agent’s booking, move or cancellation only if the agent tells them.
- When the mail service gives no clear answer to a send, Dial does not send again.
- An agent’s request waiting for a yes holds no time.
- When a day’s cap or booking limit fills while a time is offered on a private link, accepting the offer is refused.

To undo, restore signed 0.5.22 on the same store and keep 0110. First clear the future bookings of every added person and remove them with `dial.people.remove`, or their events show on the first person’s page and mail names the first person. The full order is in [the agent door guide](src/agent-door/README.md#go-back-to-0522).

## 0.5.22 — 2026-12-22

Agent bookings used to be silent and no longer are. When an agent books, moves or cancels, Dial now emails the customer, any guests and the hosts, as when a host does it. The confirmation carries the private link to move or cancel. The agent never sees that link and is told not to write as well. The owner decides first whether agents may send this mail. Until then, agents’ bookings work as before, without mail. A person who asked Dial to stop cannot make a new booking. They still get the answer to what they do with their own link, and invitations that a calendar provider sends are not covered. A refused message template or tool call now says what is wrong and what fits. The mail was tested with stand-ins, not with a real mail provider.

When an agent asks a person for a yes, the person now has 30 days to answer, or as long as the company’s policy says. The request no longer ends when the agent’s key does. A No, Stop, Pause, unpairing, or withdrawing the key, the consent or the agent still ends it at once. A yes runs the action once, and never one the policy has since blocked.

Before updating, ask the owner whether agents’ bookings, moves and cancellations may email the customer, any guests and the hosts. The owner answers the external class in company policy: autonomous, review, approval or blocked. A policy that already answers external, or has a rule for *, applies to this mail from the first booking after the update, so check it first. Without an answer the three actions still work and send nothing, and notices.ownerDecision names the page where the owner decides. Settle approvals before updating. One that is still waiting keeps the deadline it was given, and a yes given after the update is refused, so the agent must ask again.

A new request waits as long as its policy rule says, up to 30 days; the standard policy now says 30 days. A policy saved earlier keeps the wait written in it, and the earlier policy editor wrote one day (P1D): change it to P30D for the longer wait. The same call with the same idempotency key, under a later token of that agent, returns the waiting request and later its one receipt. A yes is decided under the policy in force at that moment. What is now blocked does not run, and if other people must now approve, or the facts changed, the agent asks again. While the current signed policy is late, the yes answers policy_unavailable and the request keeps waiting, so say yes again. A Business token can now last 24 hours, and the door advertises bearer_max_lifetime_seconds. One longer than 15 minutes ends when a newer policy is adopted, a Pause included, and the Business issues another.

Apply 0108, the only migration. No number after it is used here. Then list the tools again: descriptions, classes and answers changed. After dial.bookings.create, reschedule or cancel, read notices and do not send your own message unless next says so. Queued is not delivered: check deliveryId in dial.delivery.list. A stopped person cannot make a new booking, and a stop does not cover invitations sent by the calendar provider. A Business must repeat earlier withdrawals of agents and consents in every later policy. A new write with an unknown argument is refused, but an unknown name inside a nested object or list can still be dropped without a word, so compare the answer with what you sent. Mail was tested with stand-ins only. Send yourself one booking before relying on it.

Known faults that can cost money: none. Known faults that can lose a booking:

- While external is unanswered, the customer hears of an agent’s booking, move or cancellation only if the agent tells them. The owner should answer external before agents book.
- When the mail service gives no clear answer to a send, Dial does not send again, so the customer may hear nothing. The owner should look at failed deliveries on the booking and contact the customer.
- A waiting request holds no time. If the time is taken or has passed when the yes comes, nothing is booked and the agent must ask again.

To undo, stop agent work, settle approvals, pause mail and review the queue, because 0.5.21 sends what is still queued. Restore signed 0.5.21 on the same store and keep 0108. Then run once, or publish the next policy sequence:

```sql
UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1;
```

Until then 0.5.21 refuses to renew the policy. Agents’ bookings are silent again there, so list the tools again.

Requests opened on 0.5.22 stay listed on 0.5.21, some for weeks. Do not answer them there. A yes on 0.5.21 closes the request without running it (approval_evidence_changed), and it stays closed after going forward again, so the agent must ask again. One that nobody answered works again after going forward. 0.5.21 also refuses tokens that last longer than 15 minutes, so the Business must issue short ones again.

## 0.5.21 — 2026-12-22

An agent can now tell an owner where each call came from and which open hours nobody took, follow every booking change from a saved position, link a booking to its deal in another system, and record that a person asked not to be written to. An exact email address already on the block list now also stops Dial’s own email to it, including mail already queued. Calendar providers still send their own invitations. An agent’s direct booking, move or cancellation sends the customer nothing, and the answer says so. When a booking has a calendar entry, the agent learns that the customer can change it with the link in their confirmation email.

Before updating, review Settings, Blocked addresses: Dial stops its own email, receipts and invoices included, to every exact address there except teammates. A blocked domain still only refuses new bookings. Remove an entry to resume mail. Merging clients now blocks all their addresses if one is blocked. Existing dial:read grants can call dial.bookings.changes. dial.bookings.link_opportunity needs a new dial:link grant and dial.clients.stop a new dial:stop grant. No existing grant gains either. After dial.bookings.create, reschedule or cancel, read notices: Dial has told the customer nothing. Tell them yourself, unless contactStopped is true. Then do not write to them and tell the host. Calendar providers still send their own invitations. State attribution when booking, copy it when replacing a booking, and add it to a private offer link as query parameters. No setup or migration change. To undo, first pause mail and review the queue: 0.5.20 will send mail still queued to a stopped person. Then restore signed 0.5.20 on the same store. Stops remain as blocked addresses that refuse new bookings. Links and sources remain. Agents get tool_not_found for the three new tools.

## 0.5.20 — 2026-12-21

Before promising a date, an agent can check up to 31 host dates with dial.availability.capacity: free starts, how many more bookings fit, why starts are excluded, the time zone and when it was computed. Existing dial:availability grants gain this read, including counts of committed bookings and holds, but no other customer’s details. The answer reserves nothing. The calendar is read a week at a time from the first date, and one failed calendar read makes that whole week unknown. With no calendar connected, Dial knows only its own bookings.

Existing dial:availability grants can call dial.availability.capacity without a new grant. Tell the owner that this includes counts of committed bookings and holds. Revoke the grant if that is not wanted. Including the customer’s own booking also needs dial:outcomes or dial:read and a policy that allows the sensitive class. Quote computedAt and the time zone, never promise an unknown date, and read again just before booking or holding. A null action in next cannot work now. No setup or migration change. To undo, restore signed 0.5.19 on the same store. There is nothing to migrate or clean up. Agents then get tool_not_found and return to dial.availability.slots.

## 0.5.19 — 2026-12-21

If a private offer’s creation reply is lost and consent changes, the sponsoring owner can now find the exact offer using the original creation key and private request details. No link or offer ID is needed. The owner can check the hold, withdraw an open offer or trace a confirmed booking. Recovery returns no booking URL and sends nothing.

Under the creating grant use dial.booking_links.outcome with the original creationKey, then dial.booking_links.handoff by ID. Keep the URL private. bookableStarts can change before selection and confirmation. After consent loss follow the native owner procedure in src/agent-door/README.md. Leave ambiguous results unresolved. Never issue a replacement. No setup or migration change. Before rollback, isolate calls, decisions, retries, queues and jobs outside the Worker. Stop leaves links live. Reconcile effects and native holds separately, reject pending proposals, withdraw outstanding offers and verify denial before retiring grants. Drain and freeze writers, back up privately and restore signed 0.5.18 on the same stores and bindings in isolation. Keep recovery clients paused. Preserve the ledger through 0107, keys, grants, revocations, decisions, bookings, erasures, audit, evidence, receipts and queues without replay or resend.

## 0.5.18 — 2026-12-21

When one offered time becomes busy, the creating manager can retrieve the same private link with the remaining bookable starts. Dial returns no link if every time is unavailable or a calendar check is incomplete. Retrieval reserves nothing and sends nothing.

Use dial.booking_links.outcome with the original creationKey, then dial.booking_links.handoff with the recovered ID under the creating grant. Read bookableStarts for the current choices and keep the URL in private response metadata. Selection and confirmation recheck availability. No migration or setup change. To roll back, pause intake, retries and consumers. Reconcile effects and native holds separately, reject proposals and withdraw outstanding offers. Verify denial before retiring access. Stop alone leaves links live. Drain and freeze writers, back up privately and restore 0.5.17 on the same stores and bindings. Keep clients that require bookableStarts paused. Retain 0107, keys, grants, revocations, decisions, bookings, erasures, audit, receipts and queues without replay or resend.

## 0.5.17 — 2026-12-21

A manager with the new dial:offer-times scope can offer 1–12 distinct available starts for one free event with immediate confirmation. One named prospect can book once. Creation and private handoff send nothing. Existing dial:offer and REST offered-times:write grants still require exactly three starts.

Grant dial:offer-times separately. Use dial:offer-read and dial:availability for discovery and dial:offer-handoff for private retrieval. Recover a lost reply through dial.booking_links.outcome with the original creationKey. No migration or setup change. Before rollback, pause intake and consumers, reconcile original holds and receipts, reject proposals and withdraw outstanding offers before retiring access. Stop alone leaves links usable. Drain and freeze writers, back up privately and restore 0.5.16 on the same stores and bindings. Retain 0107, keys, grants, revocations, decisions, bookings, erasures, audit, receipts and queues. Keep new work paused and reconcile by ID without replay or resend.

## 0.5.16 — 2026-12-21

A delegated manager can offer three available times to one named prospect for a free event with immediate confirmation. A separate private handoff returns the single-use link. Dial sends no invitation. Reconcile by offer ID or creation key to find the exact booking. Matching details do not prove mailbox ownership, delivery, attendance or revenue.

No schema or setup change. Grant dial:offer-read, dial:availability, dial:offer and dial:offer-handoff explicitly. Before rollback pause intake and queues, reconcile original holds and receipts, reject outstanding proposals, withdraw open offers and retire new grants. Freeze writers and back up privately. Serve 0.5.15 on the same stores and bindings. Keep all migrations through 0107, keys, bookings, erasures, revocations, decisions, audit, receipts and queues. Keep offer work paused and reconcile by ID without replay or resend.

## 0.5.15 — 2026-12-20

Managed builds use the qualified Delivery workflow. Each project step
that needs pnpm runs version 10.12.4 through npx, so a Node runner can
install dependencies, build and run full verification without a global
pnpm installation. Setup and optional Stripe settings are unchanged.

No migration. Before rollback, pause imports, writes and queues. Back up
privately and serve 0.5.14 on the same stores. Keep 0107, keys, grants,
revocations, decisions, audit and receipts. Reconcile by ID without replay.
Keep Managed imports paused because 0.5.14 fails Managed prepare.

## 0.5.14 — 2026-12-20

Managed import now leaves installer verification keys out of owner setup.
Free bookings still need no Stripe settings. For Connect, supply all three
Stripe settings privately.

A paired Business can use its own authorized `dial:read` token without
installer keys. Standalone installer grants for `scheduling-read` still
require an explicitly configured verification key and an active owner.
Managed import does not provision installer access.

No migration. Before rollback, pause new Managed imports, writes and queues.
Back up privately and serve 0.5.13 on the same stores. Retain 0107, keys,
grants, decisions, audit, revocations and receipts. Reconcile pending work
without replay. Keep new Managed imports paused because 0.5.13 declares
a reserved installer input.

## 0.5.13 — 2026-12-20

Owners and authorized agents can add private fields beyond 20 per record
type, including when they add fields at the same time. Backups preserve
the extra definitions and answers. Storage and individual value limits
still apply.

Imported setup accepts `STRIPE_CONNECT_CLIENT_ID` as an optional secret.
Free bookings need no Stripe settings.

No migration. To roll back, pause writes and queues first. Back up privately
and run 0.5.12 against the retained stores. Keep 0107, definitions, answers,
grants, pending decisions, keys, audit, receipts and revocations intact.
Reconcile pending work before resuming. Do not replay deliveries.
0.5.12 can read existing fields but refuses new definitions at 20 and
rejects archive restores above 20 fields per type. Restore expanded
archives with 0.5.13 or a compatible later version.

## 0.5.12 — 2026-12-20

Use `GET /docs/agents` with `Accept: application/json` to check public tool
names, scopes, read hints and requirements before authorizing an agent.
The declaration reports available deployment identifiers. Verify the active
artifact independently. Browser requests still receive HTML.

`events:read` admits the change feed. Client and poll changes also require
`dial:read` and current native access. Transferring an event removes its poll
history from the old host's results. The participant count must qualify for
autonomous sensitive access without an applicable daily cap. Use the separate
poll read for metered or reviewed work. Owners can follow older approvals and
reviews independently, even through pages with no visible requests.

No migration. Before reverting, isolate `dial.events.list` because 0.5.11 can
expose poll history. Pause writes and queues, settle decisions and revoke
affected access. Serve 0.5.11 with those reads isolated on the retained stores.
Keep 0107, keys, queues, receipts, audit, revocations and retirement records.
Do not replay deliveries.

## 0.5.11 — 2026-12-20

Grant the scheduling coordinator each permission separately. It can find open
slots, silently book an agreed free appointment, move or cancel a future
occurrence, mark or correct attendance after it ends, and read outcomes.
Existing grants stay unchanged. Booking history identifies the scheduling agent.
Tasks that require payment, a provider write or a host decision stay with the
authorized person. No notifications are sent by these actions.

Use `dial.bookings.list` with the exact installation and opportunity IDs to
recheck a link after a correction. Settings can grant a machine application
`opportunities:read` for one host and installation. A link alone proves no
attendance, consent or sales attribution. Tool discovery follows current scopes.
Client change metadata requires current client access and sensitive permission.

No migration. To revert, stop writes and queues, resolve pending work, revoke
new grants and machine readers and serve 0.5.10 on the same stores. Keep
affected reads paused because older code can expose transferred records and
client metadata. Retain 0107 and all receipts. Do not replay deliveries.

## 0.5.10 — 2026-12-20

With `dial:read`, find bookings for one sales opportunity across all dates
with `dial.bookings.list({"installationId":"west_01","opportunityId":"opp_42"})`.
Both IDs are exact and case-sensitive. Dial checks the current native host
and latest machine receipt before counting and paging. Results include
moves and cancellations, current occurrence times and separate attendance.
Hosts can open or reload booking details even when no link exists.

In Settings, verify the upstream installation ID and grant **Link bookings
to sales opportunities** to a machine application. Existing grants gain
no permission. Use the latest receipt to correct or withdraw a link.
Withdrawal removes the match. Revoking the writer stops new writes and
preserves previous evidence. Report drill-through shows the current link
separately from visitor attribution. Verify the writer and upstream facts
independently. A link proves no qualification, attendance, payment or consent.

Back up 0.5.9 and record the serving version and bindings. For hosted D1,
take a Time Travel bookmark before upgrading. Apply
`0107_booking_opportunities.sql` once and verify booking and report reads.

To roll back, stop writes and queues, revoke linking applications and
serve 0.5.9 on the same stores. Keep 0107, its migration record and all
history. Leave writes and queues stopped until compatible code returns.
Do not restore an older snapshot or replay deliveries.

## 0.5.9 — 2026-12-20

Pass `utm_campaign` to `dial.reports.scheduling` to filter every tile by an
exact, case-sensitive campaign name. Repeat the campaign, host dates and any
event type in `dial.reports.drill_through`. Choose the `attendance` tile and
`attended` bucket to see which bookings were held.

Hosts can open More on an ended booking to correct attendance. The history
keeps both marks. Only the latest counts, and unmarked bookings stay out
of the rate. Corrections leave guest notices unchanged.

Back up 0.5.8 before updating in place. No migration is required. To roll
back, run 0.5.8 on the same stores without replaying deliveries.

## 0.5.8 — 2026-12-19

Agents can trace submitted campaign and source values from scheduling reports to bookings, including long campaign names. Delivery records distinguish guest confirmations, reschedules and cancellations when the notice kind was recorded. These link values come from visitors and do not verify a CRM deal.

Back up before updating. No migration is required. To roll back, reinstall 0.5.7 on the same stores without replaying deliveries.

## 0.5.7 — 2026-12-16

Overview puts recent bookings and alternative requests above event types
and setup. The sidebar groups scheduling and account links and keeps
long profile descriptions within the available space. Demo navigation
now waits for the workspace to load before adding the Run Dial link.

Bookings shows each invitee’s event, time and status together. On phones,
open More filters for the extra options. Closing the panel keeps those
filters active and shows how many are in use.

Back up 0.5.6 before updating in place with rer 0.2.245. No migrations
are required. Public booking pages and scheduling rules are unchanged.

## 0.5.6 — 2026-12-12

Dial inherits Base’s instructions for company setup, deployment, and updates.
A company’s agent can fill the first booking page using
`rer setup --answers`. The existing scoped agent door lists Dial’s scheduling
tools, with a live reference at `/docs/agents`.

Dial pins rer 0.2.245. Owner links in preview and demo now follow Dial’s
sign-in destination. Business can verify the active owner after setup.
The agent door supports signed Business decision relay,
retained event reads and durable Business access revocations. Erasing a client
clears linked approval details and replay results.

Back up 0.5.5 before updating in place. Apply `0105_base_agent_authority.sql`
before `0106_agent_approval_erasure.sql`. The first migration adopts Base’s
authority and mailbox schema. The second repairs older erased approval reads
and prevents delayed writes from restoring erased payloads.

## 0.5.5 — 2026-12-03

Dial 0.5.5 opens filled for a business an agent sets up. `rer setup --answers` with a `company` (name, time zone, introduction, the people named on the page, services with their lengths, and weekly hours) becomes the public booking page at `/book/<name-as-handle>`: the host profile, Your hours, and one event type per service on those hours, published once as the installer. Each service takes place at the company's address, on its phone, or as a call to the invitee. The owner's own profile, hours and event types always win, a demo never applies it, and mail and calendar stay the owner's steps; the owner still copies the first link and finishes `/setup`. It pins rer 0.2.179, whose restore holds restored staff until the owner invites them again.

There are no migrations.

## 0.5.4 — 2026-12-01

Dial 0.5.4 shows the business name saved by rer setup, not "Dial", across the signed-in workspace: the navigation wordmark, the setup header, operator sign-in, browser titles and the page-not-found message. Long names wrap on narrow screens, and the Dev/Demo marker stays beside the name. It pins rer 0.2.163, whose rer setup writes that name to src/branding.json.

There are no migrations.

## 0.5.3 — 2026-12-01

Dial 0.5.3 stops sending a probe to the managed-mail relay every minute. It pins rer 0.2.140.

Dial used to send an empty `{}` message to the managed-mail relay once a minute to check the relay's health, and the relay refused each one. That probe is removed. With `MAIL_PROVIDER=rer`, the mail check now reads Dial's own settings (the key, the relay URL and the sender) and the last refusal a real send recorded, and calls nothing. Mail health comes from real sends: an accepted send, a 401, a 402 or 403, or a 5xx is recorded, and only a real accepted send clears a recorded refusal. The Resend and SendGrid checks are unchanged.

There are no migrations. Update in place: a redeploy keeps the Worker's held key and sender.

## 0.5.2 — 2026-11-30

Dial 0.5.2 takes its mail provider and relay settings from the deploy env file. It pins rer 0.2.140.

A sender from a Run Edit Run Business (`MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and the private `MAIL_API_KEY`) goes into the private `--env-file` as it is; nothing in the checkout changes. SendGrid stays available: set `MAIL_PROVIDER=sendgrid` and give the SendGrid key as `MAIL_API_KEY`. The deploy no longer reads `SENDGRID_API_KEY`.

There are no migrations. A redeploy keeps the Worker's held key and sender. To move an existing Worker to the relay, run `rer deploy --env-file <file> --set-secret MAIL_PROVIDER,MAIL_FROM,MAIL_RELAY_URL,MAIL_API_KEY` once.

## 0.5.1 — 2026-11-25

Dial 0.5.1 supports hosted setup with mail off and owner sign-in through rer. It pins rer 0.2.140.

Deploy with `MAIL_PROVIDER=none` to set up hosted Dial without a mail sender or API key. The setup owner signs in with `rer signin`. Configure a mail provider before opening booking pages that send confirmations or management links.

This release also adds group seat capacity and English or Spanish booking confirmations. Archive preflight matches installed files against the rer migration ledger.

Back up Dial 0.5.0 before updating in place. Adopt 0.5.1 with the pinned rer 0.2.140 and apply the 39 pending migrations through the normal upgrade runner. Preserve the existing migration ledger and already applied SQL. Confirm owner access and check existing records before resuming writes.

## 0.5.0 — 2026-10-20

Dial 0.5.0 is the next regular release after 0.4.2. It is cut from main and pins rer 0.2.68.

What an owner gets:

- **Choose who hears about alternative requests.** Each event type's email settings have an **Alternative request email** choice: **Every host** (everyone with access, the default), **Selected people**, or **No email**. Every request still appears in Requests and the client still gets an acknowledgment. The choice applies to requests made after you save it, and a selection must name at least one person who currently has access.
- **Manage links in calendar invitations.** When an event's calendar invitation replaces Dial's own confirmation, the invitation carries a private link. The invitee uses it to have a fresh manage link emailed to the address they booked with; the earlier manage link then stops working, and both the page and the email say so. The link is on for every event type, existing ones included, and can be turned off per event type.
- **Who blocked an address.** Settings lists who added each blocked address or domain and when, in your zone.
- **A backup made by 0.4.2 restores.** A backup made by 0.4.2 or 0.4.1 restores into 0.5.0 with every record and file, and gets the invitation-link setting turned on, as migration 0064 does. Older backups still restore as in 0.4.2.
- The contract now records sign-in protection on every private page, Calendly move-in, booking-mail recipients, attendance marks, operator-created bookings, request handling, operator management, private fields and the owner editor as done for a single-owner workspace.

Back up first. Locally: stop dev, run `rer export --output exports/before-0.5.0.rer` and keep `.dev.vars` with it, then pull and run `rer install`, `rer setup` and `rer dev`. Hosted: download a backup at Settings → Export status → Download backup, copy `.rer/deploy/<environment>.secrets.env` from the deploying checkout, then pull and `rer deploy` the same environment from that checkout. Migrations `0064_invitation_manage_link.sql` (turns the invitation manage link on for existing events and retained booking emails) and `0065_invitation_rotation_audit.sql` (lets booking history record a replacement link, keeping every existing history row) apply in order and keep existing data.

Not in this release: roles. Every person with access acts as an owner until roles and delegation ship, so the "done" clauses above are done for a single-owner workspace. Also not in it: team scheduling (round-robin, collective and group events) and the two-host mail journeys that come with it, routing forms, payments, SMS and workflows, Microsoft 365, iCloud, Zoom, Teams, Webex and GoTo, CRM and Slack integrations, meeting polls, approvals, recurring bookings, invitee languages, native apps and add-ins. The Google Calendar and Meet features are covered by tests against a simulated Google; this release was not checked against a real Google account.

Known issues:

- Hosted restore is not exposed. A hosted backup restores into an empty local install.
- `rer deploy --remove` deletes `.rer/deploy/<environment>.secrets.env`, which holds the deployment's `SESSION_SECRET`. Copy that file somewhere private before you remove a deployment; a hosted backup cannot be restored without it.
- When an invitee cancels within seconds of booking, before the confirmation email has left the queue, Dial drops the queued confirmation and sends only the cancellation.
- A new Worker's Cron schedule can take up to about two hours to start on some Cloudflare accounts, which delays reminders until then.
- RER Managed mail cannot set a Reply-To, so replies to Managed booking emails do not reach the host.
- Muting booking mail does not stop alternative-request notices; use the event type's Alternative request email choice for those.
- Capacity limits are design targets, not measured hosted capacity.

## 0.4.2 — 2026-10-19

Dial 0.4.2 fixes restoring older backups. It is cut from main and pins rer 0.2.68.

- **A backup made by the previous version now restores.** A backup made by the Dial version listed in the catalogue before 0.4.1 (before migrations 0062 and 0063) stopped with `schema_mismatch` when you restored it into 0.4.1, so the newer Dial could not take in your existing data. It now restores with every archived record and file. Booking links get the two new offered-time fields empty, as 0062 leaves them. Saved confirmation wording gets the invitee confirmation switched on, as 0063 does. Dial still checks the backup against that earlier version's exact migrations and schema, and a backup that matches neither refuses as before.
- **Pins rer 0.2.68**, which reads RER Managed's migration record when it places an older backup.

No new migrations. The update steps and known issues listed for 0.4.1 still apply.

## 0.4.1 — 2026-10-19

Dial 0.4.1 fixes backups on RER Managed. It is cut from main and pins rer 0.2.65.

- **Backups work on an install that RER Managed set up.** On 0.4.0, Download backup (Settings → Export status), `rer export` and restore stopped with `archive-unclassified-schema`, so you could not back up or move your Dial. RER Managed keeps a record of the migrations it applied in a table called `rer_migrations`, and Dial did not recognise it. Dial now recognises that record, checks that it lists exactly this release's migrations with their hashes, never puts it in the archive and leaves the destination's own record untouched when it restores. Any other unknown table still stops a backup, as before.
- **Erasing a person works on RER Managed.** Erasing a person or an operator on a Managed install stopped with `unclassified_table:rer_migrations` for the same reason; it now goes ahead.
- **Invitee confirmations can be switched off per event.** When the calendar invitation already reaches the invitee, an event type can turn off Dial's own confirmation email. It is on for every existing event. Only a calendar invitation that was actually sent replaces it, and a confirmation that was not sent is labelled Not sent in the booking record.
- **Failed emails are retried within an hour.** A provider's request to wait longer no longer pushes retries past one hour after the first attempt.

Migration `0063_invitee_confirmation.sql` is additive: it turns the new invitee-confirmation choice on for existing events and bookings, so they keep sending confirmations.

Back up first (on a Managed install where 0.4.0 refused the backup, update first and then download it). Locally: stop dev, run `rer export --output exports/before-0.4.1.rer` and keep `.dev.vars` with it, then pull and run `rer install`, `rer setup` and `rer dev`. Hosted: download a backup at Settings → Export status → Download backup, copy `.rer/deploy/<environment>.secrets.env` from the deploying checkout, then pull and `rer deploy` the same environment from that checkout. RER Managed applies the migration itself.

The known issues listed for 0.4.0 still apply.

## 0.4.0 — 2026-10-19

Dial 0.4.0 is the next regular release after 0.3.0. It is cut from main and pins rer 0.2.65.

What an owner gets:

- **Meeting lengths and locations.** An event type offers one to four lengths and the invitee picks one before choosing a time; availability, the calendar event, the .ics file, emails and reminders use the chosen length. An event can offer several locations, including Ask invitee and the invitee's own phone number. Invitees see only the public label until they book. Duplicate makes an independent draft copy of an event.
- **Scheduling rules.** Phone-number questions (stored in E.164) and dropdown questions; a 45-minute start increment; booking horizons counted in calendar days or weekdays, a fixed date range or indefinite; per-day, week and month caps on bookings or minutes, per event or across events; shared named schedules with US federal holidays (each date can be reopened) and time off; a locked meeting timezone for in-person events; separate rescheduling and cancellation cut-offs and a reschedule limit per event.
- **Links.** Single-use and one-off private booking links; host-offered specific times, sent as a link or an email, with an optional hold that is released when the invitee books or the offer expires; links and embeds that prefill name, email and answers and record UTM and source values on the booking.
- **After booking.** An event can send invitees to your own HTTPS thank-you page; their email still has the manage link. Per-event templates for the calendar invitation and the invitee's confirmation, change, cancellation, reminder and request emails. You can ask an invitee to pick a new time instead of choosing it for them; the booking, manage link and calendar event stay the same.
- **Booking records.** Each email is listed with its recipient, subject and state (queued, processing, sent, retrying or failed, with the reason). A failure stays visible after a retry succeeds. Sent means the mail provider accepted it. A confirmation whose meeting link is still being created shows a disabled, pending join button until the link is ready.
- The time picker can be used efficiently from the keyboard, and signed-in pages load their data with the document.

Release gate (19 October 2026, rer 0.2.65): on a fresh clone, the homepage jobs ran locally at 1440 and 390 px. The host saved a profile and timezone, created an event with a private in-person address, set weekly hours, published it, copied its link and finished setup. Invitees in London and Tokyo booked in their own zones from up to five suggested times, each with its reason; each got the private address, a working .ics file and a manage link, and no cookie was set. One rescheduled and one cancelled through the manage link, and Bookings showed both in the host's zone with their history. An invitee in Berlin requested another time; the host read the windows in both zones and created the agreed booking. Booking IDs and invitee emails opened nothing without the manage token. On a disposable Cloudflare deployment with SendGrid, deploy claimed the owner, who signed in from a real emailed link; the same jobs ran there, and the confirmation, reschedule, cancellation and request emails reached real inboxes, with SPF, DKIM and DMARC passing. The owner downloaded a backup from Settings, holding the hosted-only bookings and request. Removal read back nothing left. After a redeploy, email sign-in worked, and a backup from that deployment restored into an empty local install with the same content hash. A 0.3.0 install with bookings, a cancellation and a request upgraded in place: migrations 0051 to 0062 applied, every 0.3.0 row was unchanged and the upgraded app showed the old records and took a new booking.

Not in this release: the target contract's partial and missing clauses. Among them are team scheduling (round-robin, collective and group events), roles and delegation, routing forms, payments and deposits, SMS and workflows, Microsoft 365, iCloud, Zoom, Teams, Webex and GoTo, CRM and Slack integrations, meeting polls, approvals, recurring bookings, invitee languages, native apps and add-ins. Dial replaces Calendly, Acuity Scheduling and SavvyCal for the jobs on its homepage, not yet for every feature those products sell. The homepage's Google Calendar and Meet features are in the code and covered by tests against a simulated Google, but this release was not checked against a real Google account.

Known issues:

- Hosted restore is not exposed. A hosted backup restores into an empty local install.
- `rer deploy --remove` deletes `.rer/deploy/<environment>.secrets.env`, which holds the deployment's `SESSION_SECRET`. A hosted backup cannot be restored without it: import stops with "Private settings are required". Copy that file somewhere private before you remove a deployment.
- When an invitee cancels within seconds of booking, before the confirmation email has left the queue, Dial drops the queued confirmation and sends only the cancellation.
- A new Worker's Cron schedule can take up to about two hours to start on some Cloudflare accounts, which delays reminders until then.
- RER Managed mail cannot set a Reply-To, so replies to Managed booking emails do not reach the host.
- Capacity limits are design targets, not measured hosted capacity.

Back up first. Locally: stop dev, run `rer export --output exports/before-0.4.0.rer` and keep `.dev.vars` with it, then pull and run `rer install`, `rer setup` and `rer dev`. Hosted: download a backup at Settings → Export status → Download backup, copy `.rer/deploy/<environment>.secrets.env` from the deploying checkout, then pull and `rer deploy` the same environment from that checkout. Migrations `0051_phone_dropdown_questions.sql`, `0052_booking_horizons.sql`, `0053_event_duration_options.sql`, `0054_booking_link_context.sql`, `0055_availability_controls.sql`, `0056_booking_policy.sql`, `0057_correspondence.sql`, `0058_reschedule_requests.sql`, `0060_event_location_options.sql`, `0061_booking_links.sql` and `0062_offered_times.sql` apply in order and keep existing data (there is no 0059). Existing event types keep their length, location, hours, horizon and wording until you change them.

Also in this release:

- Refresh every recorded Base copy to rer-v0.2.41 together and pin rer 0.2.41. The hosted demo moves from a container to rer's native Worker Loader host: each visitor gets their own isolate with the database, booking coordinator, files and queue in their own storage. `run-demo.yml` is Base's template, recorded as a Base copy. Rer 0.2.41's native host sends `cf-connecting-ip` on the seed `/health` call, so the demo has no admission special case.
- Pin rer 0.2.25 and declare the browser sign-in route and email-hint support in the generated deployment spec, so RER opens the claimed owner’s sign-in page with their email filled in.
- Managed booking confirmations use their existing private calendar download link instead of an unsupported attachment. Both guest and host confirmations can be accepted by the relay; acceptance does not assert inbox delivery. Direct SendGrid and Resend confirmations retain the attachment.
- Docs describe rer 0.2.65's automatic local sign-in instead of the retired local outbox, name the v0.4.0 tag, and say to keep the deployment's secrets file before removal.

## 0.3.0 — 2026-10-16

- A Managed mail message the relay transport cannot carry fails at once as a permanent delivery failure, instead of an unknown outcome. The workspace checks database, storage and queue health once per signed-in session and keeps the result while you move between pages.
- Mark example and test credentials explicitly synthetic so hosted source admission accepts the fixtures.
- Pin rer 0.2.23 and adopt Base's matching mail adapter: Managed sign-in mail sends from Workers with manual redirect refusal and relay-owned automated-mail headers. RER's `login_hint` prefills the sign-in email using Base's validation, without submitting the form.

- Split push Verify into parallel checks. The unchanged README installation and real-time Cron journeys run nightly, on release tags and on demand; local `pnpm verify` still runs them all.

- Pin rer 0.2.22 and declare RER Managed mail. Configure supplies and hides the relay settings and installation credential; direct SendGrid and Resend installs retain their provider setup. Relay sends use Base’s adapter, durable admission, Retry-After-aware queue backoff and visible credential refusals. Migration `0050_managed_mail_health.sql` preserves existing provider health while adding the relay identity.
- A double-booking loser sees that the time was just taken, keeps their day and details privately in the tab for up to 30 minutes, and can choose another time. Deploy docs configure mail before the dry run and show how to clone the v0.2.0 tag beside main.

- Pin rer 0.2.20, whose removal command empties populated R2 buckets in one pass. Document `rer signin` using the maintained owner sign-in grants and confirmation handler. Grants and authentication audit remain installation-local; operator erasure covers both, including attributable confirmation counters.
- `HOME-001`: the installed Lobby and `/setup/state` both use completed onboarding. Owner admission alone keeps **Finish setup**; completion switches it to **Sign in**. The setup-token hint is shown only for editions that declare manual token claims; Dial's CLI claims its owner automatically. Existing Lobby wording and styles are unchanged.
- Anonymous requests pass host and public rate checks before archive admission. Static assets and the Lobby avoid writer receipts; provider callbacks authenticate and pass their rate check before acquiring a receipt. Admitted work still retains its receipt through background work.
- A hosted Dial sends from any sender whose address or domain the mail provider has verified, such as `hello@` or `bookings@`, not only `noreply@` or `no-reply@`. The sender check, publication and every send use the one rule, and the operations check no longer refuses an ordinary sender that the deploy setup accepted. SendGrid and Resend still verify the exact address or its domain before Settings reports the sender ready. `NOTIFY-006` now says Dial never reads mail sent to its sender.

## 0.2.0 — 2026-10-15

- Demo mode: `rer demo` (`rer dev --demo`) opens a throwaway Dial signed in as the saved owner, filled with sample data (Maya Chen's profile, three published event types and a week of bookings with four invitees, from `sample-data/dial-demo.ts` via `src/demo.ts`), with a Demo bar and nothing sent: booking mail stays in the outbox, Google Calendar is refused before any request, and the demo guard refuses every other outbound request. Its data lives in `.rer/demo/<start>/` and the checkout's own `.wrangler/state` is never opened. `deploy-demo.json`, the `container` platform and `.github/workflows/run-demo.yml` prepare the hosted demo at `demo.run-dial.com`; see DEMO.md. Pinned `@runeditrun/rer` 0.2.12.
- `rer export --origin` keeps its bounded hosted-export causes on rer 0.2.12, whose portability client reports each failure as its own approved message (an unverifiable download, an HTTP refusal, a transport failure or an unfinished job) instead of 0.2.7's fixed texts; Dial reads those messages through the client's shared diagnostic registry and still prints no response body, cookie or session path.
- `OPER-005`: first-run setup can be finished without clipboard access. When the browser denies it, **Copy booking link** shows the link in a selectable field, and **I have shared it** records the same copy report through the same authenticated route.
- `DATA-002`: erasing a person who is one invitee of another person's imported booking (a cancelled guest) now completes instead of refusing with `erasure_import_shared_source`. Adopted Base `6c8374d`'s import kit (additive migrations `0045_import_preparation_steps.sql`, `0046_import_stream_sources.sql`); the person's invitee values leave every retained payload, before-image and original, the peer's native record stays byte-identical and its import keeps resume and undo, and an opaque invitee tombstone refuses a later upload still carrying them. Dial's copy of the kit's `erasure-writes.ts` rebinds a multi-job source claim to its own job's decision (see `modules/PROVENANCE.md`).
- Pinned `@runeditrun/rer` 0.2.7. README, the install guide and the handover describe installing the latest `rer`, the package without a patch, tag `v0.1.0`, and the installed Lobby beside the separate run site.
- `DATA-003` catch-up: after an import is applied, a newer capture of the same Calendly account previews as a catch-up. Records already saved are matched by source identity and left exactly as Dial holds them; new event types and future bookings import with the same review, silently, under their own job, resume and undo. The preview lists, for every still-future imported booking, whether it is unchanged, moved at source, cancelled at source, has a changed invitee, or is no longer in the capture. Nothing changes until the operator decides: release this time (cancel without an email, because the source already told the invitee; a stated `NOTIFY-004` exception recorded in DIVERGENCE.md), keep, or the ordinary cancel and reschedule. A different source account, a capture taken while another import is unfinished, and records kept by a retained undo are refused. Report version 2 adds the mode, capture time, already-here counts and differences (version 1 reports still validate). Migration `0040_move_in_cutover.sql` stores capture times, old scheduling links and differences natively, so they survive reload, erasure (a person's rows go with them) and archives. The downloader now also captures cancelled future events, which catch-up needs.
- Settings → Move in has a Switch over checklist (linked from the Overview checklist once an import exists): old and Dial links per imported event type with status or exact publication reason and a CSV list, the earliest day Calendly can be closed without stranding an invitee, unresolved differences, calendar and sending-address readiness from publication's own checks, and the last capture's date. Dial never contacts Calendly. docs/importing.md gains Catch up, Switch over and Cutover day sections.
- `NOTIFY-007`: every calendar failure the connection health check can see now alerts within 60 seconds of its onset, from the moment a calendar is connected, and brief errors never alert. The connection watch's probe makes the health check's own two reads (the destination calendar lookup and a free/busy read over the conflict calendars) instead of the lookup alone, so a conflict calendar that is unshared or deleted alerts 49.3 s after onset at the slowest phase instead of 79.3 s. The probe runs 30 s after each healthy check rather than on each minute and half minute, so it no longer repeats the scheduled pass's reads: provider calls stay at 5,760 connection-check calls a day per connection (2,880 destination lookups and 2,880 free/busy reads; before, 4,320 lookups and 1,440 free/busy reads), plus an hourly token refresh. The watch starts when a connection reads healthy (connect, reconnect or re-authorise) instead of at the next scheduled pass, so a failure in the first minute alerts 51.0 s after onset instead of 79.2 s. A sighting on a healthy connection starts an incident that is re-checked 10 s and confirmed 20 s later; a re-check that reads healthy ends it, and the confirmation alerts only if the connection stayed unhealthy since the sighting. A second brief error that spans an earlier error's confirmation no longer sends an alert and a recovery notice. `node scripts/lifecycle/connection-alert-timing.mjs` now also times the conflict-calendar and first-minute failures and runs the two-brief-errors case; journey step 6c's unseen incident is now a conflict-calendar failure.
- `NOTIFY-007`: a persistent calendar failure alerts within 60 seconds of its onset, even when no request sees it. While a calendar connection exists, a Durable Object alarm probes the destination calendar on each minute and half minute of the clock: one calendar lookup, 2,880 Calendar API calls a day per connection on top of the one-minute pass's 2,880 (about 5,760 a day in all, plus an hourly token refresh). A request, pass or probe that first sees a healthy connection fail schedules a confirmation check 20 s later (previously 25 s), and that check is the only path that alerts on an unhealthy calendar. A failure that persists alerts once per incident, at most about 50 s after it starts; a brief error that recovers before the check sends nothing, including one that spans the one-minute scheduled pass (which used to alert on the spot and then announce recovery). Before, a failure that started just after the pass and that no request saw alerted about 85 s later. The lifecycle journey times a brief error across the pass, a persistent error, a second failure in the same incident and a new incident no request sees, measured from its onset; `node scripts/lifecycle/connection-alert-timing.mjs` times failures that start at chosen phases of the minute.
- Closed `DATA-002` at the authentication rate boundary: adopted Base `dd81be2`'s attributable rate-row hook. Sign-in counters keyed by a known operator, including the valid-link confirmation counter, are written with a `rer_erasure_rates` correlation in the same batch and erased with the operator. The vendored erasure helper is refreshed to `dd81be2` (migrations `0037_erasure_scope.sql`, `0038_erasure_rates.sql`); `0039_retire_uncorrelated_rate_rows.sql` retires every counter written before correlation existed. `modules/operator-auth/service.mjs`, `accounts/store.mjs` and `index.d.mts` carry the adaptation and left the Base copy record. Booking erasure keeps its own provider cleanup command out of the helper's completion pass.
- Fixed `CAL-006`: Google refusing a token refresh (a revoked or expired grant) was recorded as `provider_unavailable`, so Settings and the operator alert misnamed it and Dial kept retrying the refresh every minute. It is now `reauthorization_required` until the owner reconnects.
- Adopted Base `59a75ea`'s local-port closure: the CLI and onboarding are refreshed, builds refuse archives in their output (`archiveOutputGuard()`), and archives live under the unserved `exports/` (previously `.exports/`) or at an absolute path outside the checkout. `.exports/` stays git-ignored, so an archive made there before the update is not committed by `git add -A`. Archives are portability format version 2; a version 1 archive from before this change is refused, so update the original installation and export again.
- `rer dev` runs Dial's deployed Cron schedule on its minute: root `wrangler.jsonc` declares the template's `triggers.crons` for the maintained CLI, and rendering refuses when the two differ. `node scripts/verify-lifecycle-journey.mjs` (test `tests/lifecycle-journey.test.mjs`) drives one booking lifecycle on that schedule through public doors, with production Google and SendGrid adapters over synthetic provider HTTP.
- Fixed `AVAIL-002`/`BOOK-007`/`BOOK-008`: with the destination calendar also selected as a conflict calendar, Dial read its own managed event back as external busy time, so a cancelled booking's time stayed blocked until the provider cancellation and the five-minute busy cache had both passed, and a booking could not move to a time overlapping its own. Availability now treats Dial's last confirmed placement of each managed event, as of the busy read, as Dial's own booking.
- A signed-out request to `/api/app/*` reads and drops its body before answering 401, as refused avatar uploads already did.
- Corrected the native archive fixture to save its actual served origin, added private CLI failure classification, and strengthened both old-archive refusal checks with empty destination and unchanged erasure-trust proof. Root passed four targeted native cases and four native origin/privacy checks on `526fd05477c705c5ba385917ef547919972e52ab` plus the four test-helper changes. Product rules and migrations are unchanged; no permanent case was added or removed. The prior exact-head CI failure remains cause-unresolved; current integrated proof is in the maintainers' private verification notes (not published), and full DATA-002 remains open.
- Added the additive auth-domain step-up schema in migration `0031_auth_domain_rules_step_up.sql`; the narrow atomic auth rate-write hook required by erasure acceptance remains open.
- Added host avatar upload and public delivery for the current avatar (migration `0032_host_avatar.sql`), with durable upload/cleanup authority across storage failures, concurrent replacement/removal and Worker restart.
- Added the OPER-003 booking filters and literal full Unicode case-insensitive invitee search, with folded search values maintained by migration `0033_booking_search.sql`.
- Added private operator annotations for event types, bookings and availability requests, stored in extension-owned sidecars by migration `0034_extension_custom_fields.sql`.
- Added person-level and operator-erasure support in additive migrations `0035_person_erasure.sql` and `0036_person_record_erasure.sql`. The scoped fresh gate on exact source `c86785fc5c886c63dc655c258fb20749722e6042` passed the overlap and SDK custody repairs: matching invitee records are removed under one confirmation while the native identity is explicitly retained; same-store SDK rows were logically retired with D1/R2 controls unchanged. That gate remains qualified only on `c86785f`. Separate disconnected archive receipts passed on code head `b272d047e5f11a284ec0a8e6fa8c88cd1580d065` and documentation head `7157875bc8c8c41c956d49a5dad8589ce45a3be9`. The later `d32ccb74c5f21a2f2b7470c85dd02b63551cfad6` candidate has a bounded exact-source compatibility gate; these source-specific results do not qualify another head. Full `DATA-002` remains open because native valid-confirmation rate state survives ordinary operator removal and the maintained auth API lacks an atomic rate-write correlation hook.
- Adopted the GO erasure design's 11-file runtime helper from Base `4eed99c6a4ca708a9db70d4b5759f5678053cdf5`, while retaining the whole CLI origin. The newer Base aggregate gate recorded 14/24 stages passing and is not green; no completion claim follows from helper adoption.
- The maintained local browser audit passed 7/7 journeys and recorded 68 actual axe scans; the bounded run passed 203 checks across 83 scans with zero serious or critical findings. Bounded local capacity checks also passed.
- Whole WCAG conformance, production capacity at declared limits, live Google Calendar owner acceptance, publication and tagging remain unproved. Part 5's scoped erasure-fix gate is Done on exact source `c86785fc5c886c63dc655c258fb20749722e6042`, but complete erasure remains open at the rate-attribution boundary. Verify run `38134122328` failed on earlier source `cd10e2e49db6e408d8bbdea4fb9217e516132ab5` with 588/589 passing. The published 390 px cold-host `[BASE-PUBLIC-003]` failure has a scoped local fix in `c480758c0750e689c0238fe887812241331f0de6`, integrated by exact source `7b6576a702e11201b80ad350942f8fd1388b011b`. The fresh scoped gate and root rerun on `7b6576a` passed the 390 px journey, `[AUTH-001]`, native health-lifecycle scenarios, anonymous/revoked-cookie 401 checks, targeted tests, typecheck and lint with assertions unchanged; these gates qualify only their recorded source. Historical Verify runs `38139915110` on `b272d047e5f11a284ec0a8e6fa8c88cd1580d065` and `38141489719` on `7157875bc8c8c41c956d49a5dad8589ce45a3be9` both failed with 571/593 passed, 22 failed and zero skipped/cancelled. The later `d32ccb74c5f21a2f2b7470c85dd02b63551cfad6` bounded compatibility gate passed 20 existing tests, three independent held-out cases, typecheck and touched-file lint. Root's independent rerun on exact `d32` also passed the same 20 native tests, H4/H5/H7 3/3, typecheck and touched-file lint; see the maintainers' private verification notes (not published). These scoped checks do not establish full CI on the final docs-bearing head. Consult the maintainers' private verification notes (not published) for its actual Verify disposition and latest archive receipt. Full `DATA-002`, complete WCAG conformance, production capacity, live Google Calendar/owner-gated, final OPER-001 m1, publication, tagging and public release remain unproved. The initial timing outliers remain unattributed; the later instrumented native timing run observed no request above 500 ms.
- Fixed the delayed operator-mail recipient race on `d32ccb74c5f21a2f2b7470c85dd02b63551cfad6`: five production producer paths atomically recheck current native and product operator ID, access generation, normalized email, active status and nonerased state in the outbox `INSERT ... SELECT`. A stale selection after actual removal and fresh invitation omits that operator's personal mail row while booking/request work and eligible invitee mail still commit. Scoped native evidence changed connection-alert 1→0, booking/reminder 3→0, cancellation 1→0 and alternative-request 1→0; the ordering suite passed 12/12 including its parent. This closes only the delayed outbox insertion race; the native valid-confirmation rate-attribution gap still prevents full `DATA-002` acceptance. See the maintainers' private verification notes (not published), `summary.json`, and the maintainers' private verification notes (not published).
- `rer dev` opens signed in as the owner (`RER_SIGNED_IN`, `RER_OPEN`); `--as co-host` and `--as signed-out` start as someone else and `--login` keeps the real email-link sign-in. Local dev sign-in, the personas and the development outbox answer only a request that presents the checkout's local key, so a tunnel or proxy to the loopback port gets 404. Dev sessions never reach a deployment or an export (migration 0030).
- The browser installer and the sign-in confirmation page wear Dial's own look (`public/rer-theme.css`).
- Added a saved-data move-in preview, reviewed import, resume, conflict-preserving undo and privacy erasure. Evidence remains synthetic-only.
- The operator app mounts the owner editor only on an install configured for it (EDITOR-001). An install without `RER_MANAGEMENT_ORIGIN` and `RER_INSTALLATION_ID` no longer requests `/api/editor/config` on every app page and logs its 503.

## 0.1.0 — first release

- Single-host scheduling with public booking, private manage links, alternative requests and operator workspace.
- Server-rendered public React documents with native Hono API and session boundaries.
- Calendar provider v2, public admission and blocking, notification preferences, and recoverable operator booking creation.
- Pinned Base operator authentication, transactional mail and deployment components; durable notification and SendGrid invocation custody.
- Event configuration revisions advance atomically even when the clock stalls or moves backwards. Concurrent changes, including date overrides, reject stale publication and in-flight booking-link copy reports; failed writes retain the prior configuration.
- Explicit request-only publication with verified mail and a saved host profile while calendar setup is pending; automatic booking keeps its full readiness checks.
- Day-first time selection groups valid weekly slots by invitee date and keeps ranked suggestions first within the selected day; PUBLIC-001 and AVAIL-005 record the presentation change without changing privacy guarantees.
- Operations checks enforce a no-reply sender and explain how to correct its configuration.
- The repository includes the owner-session dispatcher with an offline dry-run for every supported command.
- Branded multipart booking, reschedule, cancellation, reminder, acknowledgement and operator mail; reminders retain the 24-hour and 1-hour schedule.
- Private local and remote data archives restore only into a migrated empty install, exclude credentials and live capabilities, preserve original assets and durable facts, and prevent historical provider effects from replaying. Use `pnpm run import` for restore.
- Base local setup and bounded development outbox, branded sign-in/confirmation pages and mail, and plain operations input summaries.
- First-run setup tracks native authenticated booking-link copy reports, invalidated when relevant event or host identity details change.
- Deployed-install fixes found by the disposable-install run: export recognises D1's platform key-value table and Cloudflare's response for a bucket with no objects, and platform health marks each primitive independently under a five-second deadline instead of failing all three when one is slow.
- A public product landing at `/` in Dial's own look (Figtree, warm paper, ink and gold, an inline dial drawing with a one-shot hero motion), sharing its header, footer and type with a restyled `/docs`; HOME-001 records the sections, the host booking-profile link when a profile exists, the owner identity, the optional credit and the same-origin, cookie-free page. The Dial mark and favicon are redrawn for every surface.
- First-party documentation at `/docs`, rendered at build time from the repository's Markdown and published by `docs/site.json`; DOCS-001 records the sessionless, cookie-free, GET-only page and its share of the public admission budget.
- Ordered migrations 0001–0025. Migration 0016 requires operators to sign in again after upgrading from legacy authentication.

EVENT-006 adds an explicit request-only publication exception and calendar-optional fixed-location booking. Publishing enables real bookings; setup and publication now disclose that disconnected events do not check external calendar conflicts. The connected-calendar journey also refuses confirmation during an outage without creating booking or delivery side effects. Public extension points are unchanged. See [RELEASE.json](RELEASE.json) for migration instructions and [HANDOVER.md](HANDOVER.md) for unverified acceptance obligations. Live Google Calendar acceptance remains outstanding; no tag or public publication is claimed.

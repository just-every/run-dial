import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { age, connectStripe, hold, mailsTo, moneyRuntime, pay, twoServices } from "./money-week.mjs";

const reference = id => `dial-visit-${id}`;
const path = id => `/api/app/bookings/${id}`;
const day = offset => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function salon(r) {
  await connectStripe(r);
  const { cut, colour } = await twoServices(r);
  const { slots } = await r.client(`/api/public/book/salon/cut/availability?week=${day(12)}&durationMinutes=60`);
  const when = () => ({ startAt: slots.shift().startAt, inviteeTimezone: "Europe/Berlin" });
  const book = async name => (await r.owner("/api/app/bookings", { eventTypeId: cut.id, ...when(), name, email: `${name.toLowerCase()}@example.invalid`, answers: {} })).id;
  const move = id => r.owner(`${path(id)}/reschedule`, when());
  const issue = (id, expected = 200, priceCents = 6000) => r.owner(`${path(id)}/invoice`, { currency: "usd", priceCents }, "POST", expected);
  const read = (more = {}) => r.agent("bookings.to_bill", { fromDate: day(-30), throughDate: day(25), currency: "USD", taxable: false, dueInDays: 7,
    prices: [{ eventTypeId: cut.id, amount: "60" }, { eventTypeId: colour.id, amount: "120" }], ...more }, "read");
  const attend = async id => {
    await age(r, id);
    const { occurrence } = await r.agent("bookings.read", { id }, "read");
    await r.agent("bookings.attendance", { id, occurrenceId: occurrence.id, status: "attended", previousMarkedAt: null }, "attendance");
  };
  const receipt = async (id, amount, currency = "USD") => (await r.agent("desk_money.record", { id, amount, currency, method: "cash", paidOn: day(-1) }, "desk-money")).deskMoney.id;
  const review = async id => {
    const { invoiceOffer, invoiceNote } = await r.owner(`${path(id)}/money`);
    const agent = await r.agent("payments.booking_money", { id }, "read");
    assert.deepEqual([agent.invoiceOffer, agent.invoiceNote], [invoiceOffer, invoiceNote]);
    return { invoiceOffer, invoiceNote };
  };
  const effects = async () => ({
    ...await r.db.prepare(`SELECT (SELECT COUNT(*) FROM payment_movements) AS movements, (SELECT COUNT(*) FROM booking_payments) AS payments,
      (SELECT COUNT(*) FROM delivery_outbox WHERE idempotency_key LIKE 'booking:%:invoice:%') AS invoicesMailed`).first(),
    customers: r.stripe.calls("/v1/customers").length, invoices: r.stripe.calls("/v1/invoices").length, refunds: r.stripe.calls("/v1/refunds").length,
  });
  return { book, move, issue, read, attend, receipt, review, effects };
}

const other = (page, id) => page.others.find(row => row.bookingId === id);

contract(["BOOK-004", "BOOK-011", "PAY-003", "PAY-005", "PAY-008"], "a Dial invoice stays with one visit through a move, payment, refund or void and never becomes a second bill", async () => {
  const r = await moneyRuntime();
  try {
    const { book, move, issue, read, attend, review, effects } = await salon(r);
    const open = await book("Open"), paid = await book("Paid"), cancelled = await book("Cancelled"), plain = await book("Plain");
    const original = (await issue(open)).invoice;
    const beforeMove = other(await read(), open);
    assert.equal(beforeMove.reason, "not_yet");
    assert.deepEqual([beforeMove.invoice.reference, beforeMove.invoice.state], [reference(open), "issued"]);
    const moved = await move(open);
    assert.equal(moved.state, "rescheduled");
    const issued = (await issue(paid)).invoice;
    await issue(cancelled);
    await r.owner(`${path(cancelled)}/cancel`, { reason: "Closed for the day" });
    for (const id of [open, paid, plain]) await attend(id);
    const unsettled = await read();
    assert.deepEqual(unsettled.bills.map(bill => [bill.reference, bill.source.agreement, bill.total]), [[reference(plain), reference(plain), "60.00"]]);
    assert.deepEqual(other(unsettled, open).invoice, beforeMove.invoice);
    assert.deepEqual([other(unsettled, cancelled).reason, other(unsettled, cancelled).invoice.state], ["cancelled", "voided"]);
    assert.equal(other(unsettled, paid).reason, "dial_invoice");
    assert.match(other(unsettled, paid).invoice.next, /unconfirmed.*Stripe/u);
    assert.ok(!JSON.stringify(unsettled).includes(issued.url));
    assert.equal(other(unsettled, paid).balance, undefined);
    const payment = await r.stripe.payInvoice(issued.id);
    assert.deepEqual(await read(), unsettled, "even a payment at Stripe needs its signed confirmation");
    await r.stripeSays("invoice.paid", payment);
    await r.stripeSays("invoice.paid", payment);
    const check = async (state, refunded) => {
      const page = await read(), row = other(page, paid);
      assert.deepEqual(page.bills, unsettled.bills);
      assert.deepEqual([row.invoice.state, row.invoice.reference, row.invoice.amount, row.invoice.currency, row.invoice.refunded],
        [state, reference(paid), "60.00", "USD", refunded]);
      assert.deepEqual(await review(paid), { invoiceOffer: null, invoiceNote: row.invoice.next });
      assert.deepEqual(await read(), page);
    };
    await check("paid", "0.00");
    const changed = await read({ prices: [{ eventTypeId: other(unsettled, paid).eventTypeId, amount: "80" }] });
    assert.match(other(changed, paid).invoice.next, /agreed price/u);
    assert.deepEqual(changed.bills.map(bill => bill.reference), [reference(plain)]);
    const refund = amountCents => r.owner(`${path(paid)}/refunds`, { amountCents, reason: "Service adjustment", idempotencyKey: randomUUID() });
    await refund(1500);
    await check("part_refunded", "15.00");
    // Reconciliation repeats the first refund and adds one made outside Dial. Only one of each counts.
    const paymentIntent = payment.payment_intent;
    const local = (await r.owner(`${path(paid)}/money`)).money.movements.find(row => row.kind === "refund");
    const returned = (id, amount) => ({ id, amount, currency: "usd", status: "succeeded", payment_intent: paymentIntent });
    await r.stripeSays("charge.refunded", { id: "ch_synthetic", object: "charge", payment_intent: paymentIntent, currency: "usd", amount_refunded: 2000,
      refunds: { data: [returned(local.processorRef, 1500), returned("re_outside", 500)], has_more: false } });
    await check("part_refunded", "20.00");
    await refund(4000);
    await check("refunded", "60.00");
    // The client hears of each refund Dial made, once. A cancelled visit's letter says what happened to its money itself.
    const letters = async (name, subject, count) => {
      const found = () => mailsTo(r, `${name}@example.invalid`).filter(mail => mail.startsWith(subject));
      for (let tries = 0; tries < 20 && found().length < count; tries++) await r.scheduled();
      assert.equal(found().length, count, `${subject} to ${name}`);
      return found();
    };
    const [part, rest] = await letters("paid", "Refund:", 2);
    assert.ok(part.includes("$15.00 USD") && part.includes(local.processorRef) && rest.includes("$40.00 USD"), part);
    assert.match((await letters("cancelled", "Booking cancelled", 1))[0], /invoice is void/u);
    const kept = await book("Kept"), whole = await book("Whole");
    for (const id of [kept, whole]) await r.stripeSays("invoice.paid", await r.stripe.payInvoice((await issue(id)).invoice.id));
    const [, token] = (await letters("kept", "Confirmed", 1))[0].match(/\/manage\/([\w-]+)/u);
    await r.client(`/api/public/manage/${token}/cancel`, {});
    await r.owner(`${path(whole)}/cancel`, { reason: "Closed for the day" });
    const [keptLetter] = await letters("kept", "Booking cancelled", 1), [wholeLetter] = await letters("whole", "Booking cancelled", 1);
    assert.doesNotMatch(keptLetter, /nothing (is charged|was paid)|Refunded/u);
    assert.match(keptLetter, /\$60\.00 USD paid.*no automatic refund/su);
    assert.match(wholeLetter, /Refunded: \$60\.00 USD/u);
    assert.doesNotMatch(wholeLetter, /not confirmed/u);
    await letters("whole", "Refund:", 0);
    const noted = await r.agent("desk_money.record", { id: open, amount: "30", currency: "USD", method: "cash", paidOn: day(-1) }, "desk-money");
    assert.match(noted.next ?? "", /invoice.*60\.00 USD.*can still be paid/u);
    const before = await effects();
    assert.equal(before.invoices, 5);
    assert.equal(before.invoicesMailed, 5);
    const replay = await issue(open);
    assert.equal(replay.reused, true);
    assert.deepEqual(replay.invoice, original);
    assert.equal((await issue(paid)).invoice.id, issued.id);
    assert.deepEqual((await issue(cancelled, 409)).error.details, ["dial_invoice"]);
    const euro = await read({ currency: "EUR" }), stillOpen = other(euro, open);
    assert.equal(stillOpen.invoice.state, "issued");
    assert.match(stillOpen.invoice.next, /desk.*do not settle.*USD.*EUR/u);
    assert.equal(stillOpen.deskMoney[0].amount, "30.00");
    assert.equal(stillOpen.balance, undefined);
    assert.deepEqual(euro.bills.map(bill => bill.reference), [reference(plain)]);
    const pages = [];
    for (let offset = 0; offset < euro.totalCount; offset += 2) pages.push(await read({ currency: "EUR", offset, limit: 2 }));
    assert.deepEqual(pages.flatMap(page => page.bills), euro.bills);
    assert.deepEqual(pages.flatMap(page => page.others), euro.others);
    assert.deepEqual(await effects(), before, "replays and reads made no second invoice, mail or money movement");
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["BOOK-011", "PAY-003", "PAY-005", "PAY-008"], "a desk receipt, silent import, deposit or incomplete old invoice blocks a full invoice even on direct submission", async () => {
  const r = await moneyRuntime();
  try {
    const { book, move, issue, read, attend, receipt, review, effects } = await salon(r);
    const cash = await book("Cash"), silent = await book("Silent"), lost = await book("Lost"), old = await book("Old");
    const deposit = (await pay(r, await hold(r, "colour", "Deposit"))).id;
    await r.db.prepare("UPDATE bookings SET imported=1 WHERE id=?").bind(silent).run();
    // Older rows can lack a hosted URL, an invoice number, or a current idempotency key.
    for (const [id, state] of [[lost, "pending"], [old, "succeeded"]]) {
      await r.db.prepare(`INSERT INTO payment_movements(id,booking_id,kind,amount_cents,status,actor_type,reason,account_id,idempotency_key,created_at,updated_at)
        VALUES (?1,?1,'invoice',6000,?2,'operator','Older Dial','acct_wirehost',?1,?3,?3)`).bind(id, state, new Date().toISOString()).run();
    }
    const offered = { invoiceOffer: { priceCents: 6000, currency: "usd", taxRequired: false }, invoiceNote: undefined };
    const blocked = async (id, reason, message) => {
      const current = await review(id);
      assert.equal(current.invoiceOffer, null);
      assert.match(current.invoiceNote, message);
      const { error } = await issue(id, 409);
      assert.deepEqual([error.code, error.details, error.message], ["invoice_not_available", [reason], current.invoiceNote]);
    };
    const before = await effects();
    assert.deepEqual(await review(cash), offered);
    const wrong = await receipt(cash, "20", "EUR");
    await blocked(cash, "desk_payment", /desk receipts.*currency/u);
    await r.agent("desk_money.take_back", { id: wrong }, "desk-money");
    assert.deepEqual(await review(cash), offered);
    await receipt(cash, "20");
    await move(cash);
    await blocked(cash, "desk_payment", /remainder/u);
    await blocked(silent, "check_old_service", /no payment record.*before billing/u);
    await blocked(lost, "dial_invoice", /cannot confirm/u);
    await blocked(old, "dial_invoice", /confirmed payment/u);
    await receipt(deposit, "90");
    await blocked(deposit, "paid_upfront", /90.00 USD.*balance.*desk note/u);
    for (const id of [cash, silent, lost, old, deposit]) await attend(id);
    const part = await read();
    assert.deepEqual(part.bills.map(b => b.reference), [reference(silent)]);
    assert.deepEqual(part.movedIn.bills, [{ reference: reference(silent), name: "Silent" }]);
    assert.equal(other(part, deposit).reason, "dial_payment");
    assert.match(other(part, deposit).next, /90.00 USD.*desk note/u);
    assert.equal(other(part, deposit).balance, undefined);
    assert.deepEqual([other(part, lost).invoice.state, other(part, old).invoice.state], ["pending", "paid"]);
    assert.deepEqual([other(part, cash).balance.state, other(part, cash).balance.remaining, other(part, cash).balance.reference], ["part_paid", "40.00", reference(cash)]);
    await receipt(cash, "40");
    await blocked(cash, "desk_payment", /desk receipts/u);
    const full = await read();
    assert.deepEqual([other(full, cash).balance.state, other(full, cash).balance.remaining], ["settled", "0.00"]);
    assert.deepEqual(full.bills, part.bills);
    assert.deepEqual(await effects(), before);
    assert.deepEqual(r.calls, []);
    // A refund that cannot be tied to the invoice leaves the amount unknown.
    await r.db.prepare(`INSERT INTO payment_movements(id,booking_id,kind,amount_cents,status,actor_type,reason,account_id,idempotency_key,created_at,updated_at)
      VALUES (?1,?2,'refund',100,'succeeded','operator','Older Dial','acct_wirehost',?1,?3,?3)`).bind(randomUUID(), old, new Date().toISOString()).run();
    const unclear = other(await read(), old);
    assert.deepEqual([unclear.invoice.state, unclear.invoice.refunded, unclear.balance], ["unknown", null, undefined]);
    await blocked(old, "dial_invoice", /records do not agree/u);
  } finally { await r.close(); }
});

contract(["PAY-003", "PAY-005", "BOOK-004"], "an invoice whose answer was lost is looked up at Stripe before anything is said, billed or withdrawn", async () => {
  const r = await moneyRuntime();
  try {
    const { book, issue, read, attend, receipt, review, effects } = await salon(r);
    const lost = "stripe-finalize-response-lost", unmade = "stripe-invoice-response-lost", silent = "stripe-invoices-unreadable";
    const atStripe = id => r.stripe.invoiceOf(id).map(invoice => invoice.status);
    // One lost answer is made good at once.
    r.stripe.fault(lost, true);
    const quick = await book("Quick");
    assert.deepEqual([(await issue(quick)).invoice.id, (await effects()).invoicesMailed], [r.stripe.invoiceOf(quick)[0].id, 1]);
    // The rest are lost while Stripe cannot be read either, so nothing is known of them.
    r.stripe.fault(silent, true);
    const [retry, older, cash, dearer, off, paid, refused] = [await book("Retry"), await book("Older"), await book("Cash"), await book("Dearer"), await book("Off"), await book("Paid"), await book("Refused")];
    for (const id of [retry, older, cash, dearer, off, paid, refused]) assert.equal((await issue(id, 503)).error.code, "invoice_failed");
    r.stripe.fault(lost, false);
    r.stripe.fault(unmade, true);
    const begun = await book("Begun"), dropped = await book("Dropped");
    for (const id of [begun, dropped]) await issue(id, 503);
    r.stripe.fault(unmade, false);
    const live = [retry, older, cash, dearer, begun];
    for (const id of live) await attend(id);
    await r.db.prepare("UPDATE payment_movements SET created_at=?1, updated_at=?1 WHERE booking_id IN (?2, ?3)").bind(new Date(Date.now() - 86_400_000).toISOString(), older, begun).run();
    // The visit changes after the first attempt, and Dial still cannot read Stripe.
    await r.db.prepare("UPDATE bookings SET event_title='Cut and finish' WHERE id IN (?, ?)").bind(retry, begun).run();
    const before = await effects(), states = async () => { const page = await read(); return live.map(id => other(page, id).invoice.state); };
    assert.equal((await issue(retry, 503)).error.code, "invoice_failed");
    assert.deepEqual([(await read()).bills, await states()], [[], live.map(() => "pending")]);
    for (const id of [off, paid, refused, dropped]) await r.owner(`${path(id)}/cancel`, { reason: "Closed for the day" });
    assert.deepEqual([other(await read(), off).invoice.state, atStripe(off), atStripe(dropped)], ["voiding", ["open"], ["draft"]]);
    for (const id of [paid, refused]) await r.stripe.payInvoice(r.stripe.invoiceOf(id)[0].id);
    // An earlier Dial let it rest when Stripe refused to void what was paid.
    await r.db.prepare("UPDATE payment_movements SET failure_code='void_refused' WHERE booking_id=?").bind(refused).run();
    r.stripe.fault(silent, false);
    // Stripe can be read again: a cancelled visit loses its invoice, or gets its money back.
    await r.db.prepare("UPDATE payment_movements SET updated_at=? WHERE booking_id IN (?, ?, ?, ?)").bind(new Date(Date.now() - 180_000).toISOString(), off, paid, refused, dropped).run();
    await r.scheduled();
    assert.deepEqual([off, dropped, paid, refused].map(atStripe), [["void"], [], ["paid"], ["paid"]]);
    for (const id of [paid, refused]) {
      await r.stripeSays("invoice.paid", r.stripe.invoiceOf(id)[0]);
      const { paidCents, refundedCents } = (await r.owner(`${path(id)}/money`)).money.ledger;
      assert.deepEqual([paidCents, refundedCents], [6000, 6000]);
    }
    assert.equal(r.stripe.calls("/v1/refunds").length, 2, "the signed event of a payment already given back repeats nothing");
    // The others are taken over as Stripe holds them, whatever changed in between.
    await receipt(cash, "25");
    assert.deepEqual((await issue(cash, 409)).error.details, ["desk_payment"]);
    await r.agent("payments.price_set", { id: other(await read(), dearer).eventTypeId, price: { amountCents: 8000, durationPrices: [] } });
    assert.match((await issue(dearer, 409)).error.message, /60\.00.*80\.00/u);
    await r.agent("payments.price_set", { id: other(await read(), dearer).eventTypeId, price: { amountCents: 6000, durationPrices: [] } });
    for (const id of [retry, older, begun]) for (let again = 0; again < 2; again++) assert.equal((await issue(id)).invoice.id, r.stripe.invoiceOf(id)[0].id);
    assert.deepEqual([(await read()).bills, await states()], [[], live.map(() => "issued")]);
    assert.deepEqual(live.map(id => atStripe(id)), live.map(() => ["open"]));
    assert.deepEqual(await effects(), { ...before, movements: before.movements + 2, invoicesMailed: before.invoicesMailed + 3, refunds: 2 }, "each was made once, and mailed once to those who still owe it");
    // An earlier Dial called an open invoice failed. Its payment still counts.
    await r.db.prepare("UPDATE payment_movements SET status='failed', failure_code='idempotency_error', invoice_url=NULL WHERE booking_id=?").bind(older).run();
    assert.equal((await r.owner(`${path(older)}/money`)).invoiceLookup, true);
    await r.stripeSays("invoice.paid", await r.stripe.payInvoice(r.stripe.invoiceOf(older)[0].id));
    assert.match((await review(older)).invoiceNote, /confirmed payment/u);
    // A price that changed after the form was opened bills nothing.
    const stale = await book("Stale"), offer = (await review(stale)).invoiceOffer;
    const { error } = await issue(stale, 409, offer.priceCents - 1000);
    assert.deepEqual([error.details, /60\.00/u.test(error.message), atStripe(stale)], [["price_changed"], true, []]);
    const made = await effects();

    // Two forms open at the same time. The losing request either sees the reservation or reads the issued invoice.
    const same = await book("Same");
    const attempts = await Promise.all([issue(same, [200, 409]), issue(same, [200, 409])]);
    const winner = attempts.find(attempt => attempt.invoice);
    assert.ok(winner);
    for (const attempt of attempts) {
      if (attempt.invoice) assert.equal(attempt.invoice.id, winner.invoice.id);
      else assert.equal(attempt.error.code, "invoice_not_available");
    }
    assert.deepEqual(await effects(), { ...made, customers: made.customers + 1, invoices: made.invoices + 1, movements: made.movements + 1, invoicesMailed: made.invoicesMailed + 1 });
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

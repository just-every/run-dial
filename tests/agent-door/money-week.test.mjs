import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { age, connectStripe, hold, mailsTo, moneyRuntime, pay, reported, twoServices } from "./money-week.mjs";
import { eventInput } from "./native-owner.mjs";

const figures = tile => Object.fromEntries(tile.map(figure => [figure.key, figure.value]));

// By hand: two cuts at 60.00 and three deposits of 30.00 with one balance of 90.00 make 300.00; one deposit of 30.00 goes
// back and one no-show costs 40.00, so 310.00 stays. The refused payment is no booking and no money.
contract(["PAY-001", "PAY-003", "AGENT-001"], "a business paid in euros has one week of prices, deposits, a refund, a fee and a refused payment, and every page, mail and report says euros", async () => {
  const r = await moneyRuntime(), { agent, owner, client, stripe } = r;
  try {
    // The owner connects Stripe and chooses the currency; the agent can see both but change neither.
    await connectStripe(r);
    for (const [code, reason] of [["JPY", /no smaller unit/u], ["KWD", /thousandth/u]]) assert.match((await owner(`/api/app/payments/currency?to=${code}`, undefined, "GET", 400)).error.message, reason);
    const look = await owner("/api/app/payments/currency?to=EUR");
    assert.deepEqual([look.reprices, look.keeps, look.blocks], [[], [], []]);
    assert.match(look.notes.join(" "), /sales tax.*QuickBooks.*company policy/isu);
    await owner("/api/app/payments/currency", { currency: "EUR", fingerprint: look.fingerprint }, "PUT");
    const settings = await agent("payments.settings_get", {}, "read");
    assert.equal(settings.currency, "eur");
    assert.match(settings.policyLimits, /EUR.*never converted/su);
    const { cut } = await twoServices(r);

    // Anna pays in full, Ben pays a deposit and later the balance.
    const anna = await pay(r, await hold(r, "cut", "Anna")), ben = await pay(r, await hold(r, "colour", "Ben"));
    assert.deepEqual([anna.shown.amountCents, anna.shown.currency, ben.shown.depositCents, ben.shown.balanceCents, ben.shown.currency], [6000, "eur", 3000, 9000, "eur"]);
    assert.match(ben.shown.consent.text, /€20\.00.*€40\.00/su, "the card is saved for the fees in the currency they are charged in");
    const balance = `/api/public/payments/balance/${new URL((await ben.seen()).payment.balanceUrl).pathname.split("/").at(-1)}`;
    await r.settle((await client(balance, {})).checkoutUrl);
    assert.deepEqual([(await client(balance)).state, (await ben.seen()).payment.paidCents], ["paid", 12000]);

    // Cara cancels in time, Dora does not come, Emil's payment is refused.
    const cara = await pay(r, await hold(r, "colour", "Cara"));
    await client(`/api/public/manage/${cara.manage}/cancel`, { reason: "Ill" });
    const dora = await pay(r, await hold(r, "colour", "Dora")), emil = await hold(r, "cut", "Emil");
    await r.stripeSays("checkout.session.expired", { id: r.sessionOf(emil.checkoutUrl), object: "checkout.session", status: "expired" });
    assert.equal(await r.db.prepare("SELECT id FROM bookings WHERE invitee_email=?").bind(emil.email).first(), null);

    // Fred holds a cut at 60.00, the agent raises the price, and Fred still pays what he was shown.
    const held = await hold(r, "cut", "Fred");
    await agent("payments.price_set", { id: cut.id, price: { amountCents: 6500, durationPrices: [] } });
    const fred = await pay(r, held);
    assert.deepEqual([(await fred.money()).ledger.paidCents, (await fred.money()).ledger.currency], [6000, "eur"]);

    // Dora's time has passed: the agent marks the no-show, and the owner charges the fee she agreed to.
    await age(r, dora.id);
    const visit = await agent("bookings.read", { id: dora.id }, "read");
    await agent("bookings.attendance", { id: dora.id, occurrenceId: visit.occurrence.id, status: "no_show", previousMarkedAt: null }, "attendance");
    const { money } = await owner(`/api/app/bookings/${dora.id}/no-show-fee`, {});
    assert.deepEqual([money.ledger.feesCents, money.ledger.currency], [4000, "eur"]);

    // Stripe was asked for euros every time, and the report is the table made by hand.
    assert.deepEqual(stripe.calls("/v1/checkout/sessions").map(call => [Number(call["line_items[0][price_data][unit_amount]"]), call["line_items[0][price_data][currency]"]]), [6000, 3000, 9000, 3000, 3000, 6000, 6000].map(amount => [amount, "eur"]));
    assert.deepEqual([stripe.calls("/v1/refunds").map(call => call.amount), stripe.calls("/v1/payment_intents").map(call => [call.amount, call.currency])], [["3000"], [["4000", "eur"]]]);
    assert.deepEqual(figures(await reported(r)), { revenue: 30000, fees: 4000, refunds: 3000, net: 31000 });
    for (let tries = 0; tries < 20 && mailsTo(r, dora.email).length < 3; tries++) await r.scheduled();
    const sent = [anna, ben, cara, dora, fred].flatMap(({ email }) => mailsTo(r, email)).join("\n");
    for (const amount of ["€60.00", "€30.00", "€90.00", "€40.00"]) assert.ok(sent.includes(amount), `a mail states ${amount}`);
    assert.doesNotMatch(sent, /\$\d|USD/u);

    // A package is sold in euros too, and Stripe mails its receipt.
    const pack = await owner(`/api/app/event-types/${cut.id}/products`, { kind: "package", name: "Five cuts", sessions: 5, amountCents: 25000, validityDays: 180, currency: "eur" });
    await client(`/api/public/book/salon/cut/products/${pack.id}/purchase`, { email: anna.email, idempotencyKey: crypto.randomUUID(), currency: "eur" });
    const sale = stripe.calls("/v1/checkout/sessions").at(-1);
    assert.deepEqual([sale["line_items[0][price_data][currency]"], sale["payment_intent_data[receipt_email]"], sale["excluded_payment_method_types[0]"]], ["eur", anna.email, "sepa_debit"]);

    // The owner changes to US dollars. Open money stays in euros, new business is in dollars, and nothing is added up across them.
    // Ida was booked by the owner and pays an invoice; Jon was too, and has none yet.
    const booked = async (name, days) => {
      const week = new Date(r.now() + days * 86_400_000).toISOString().slice(0, 10), { slots } = await client(`/api/public/book/salon/cut/availability?week=${week}&durationMinutes=60`);
      return (await owner("/api/app/bookings", { eventTypeId: cut.id, startAt: slots[0].startAt, inviteeTimezone: "Europe/Berlin", name, email: `${name.toLowerCase()}@example.invalid`, answers: {} })).id;
    };
    const ida = await booked("Ida", 17), jon = await booked("Jon", 24);
    const { invoice } = await owner(`/api/app/bookings/${ida}/invoice`, { currency: "eur", priceCents: 6500 });
    await r.stripeSays("invoice.paid", await stripe.payInvoice(invoice.id));
    const gina = await hold(r, "cut", "Gina"), back = await owner("/api/app/payments/currency?to=USD");
    assert.deepEqual(back.keeps.filter(entry => entry.kind === "checkout").map(({ amountCents, currency }) => [amountCents, currency]), [[6500, "eur"]]);
    assert.equal((await owner("/api/app/payments/currency", { currency: "USD", fingerprint: look.fingerprint }, "PUT", 409)).error.code, "currency_preview_changed");
    await owner("/api/app/payments/currency", { currency: "USD", fingerprint: back.fingerprint }, "PUT");
    assert.equal((await (await pay(r, gina)).money()).ledger.currency, "eur");
    assert.equal((await (await pay(r, await hold(r, "cut", "Hugo"))).money()).ledger.currency, "usd");
    const refunded = (await owner(`/api/app/bookings/${ida}/refunds`, { amountCents: 2000, reason: "Shorter visit", idempotencyKey: crypto.randomUUID() })).money;
    assert.deepEqual(refunded.movements.map(({ kind, amountCents, currency, status }) => [kind, amountCents, currency, status]), [["invoice", 6500, "eur", "succeeded"], ["refund", 2000, "eur", "succeeded"]], "an invoice is given back in the currency it was paid in");
    assert.deepEqual((await owner(`/api/app/bookings/${jon}/invoice`, { currency: "eur" }, "POST", 409)).error.details, ["price_currency_changed"], "a price seen in euros is never invoiced in dollars");
    const both = figures(await reported(r));
    assert.deepEqual([both.revenue, both.revenue_eur, both.refunds_eur, both.net_eur], [6500, 43000, 5000, 42000]);
  } finally { await r.close(); }
});

contract(["PAY-001", "PAY-003", "PAY-004", "PAY-006", "EVENT-011"], "in euros, a late payment goes back, a package needs its code and ends with its money, a changed price is asked again, and a move keeps to what was agreed", async () => {
  const r = await moneyRuntime(), { agent, owner, client, stripe } = r;
  const to = async code => owner("/api/app/payments/currency", { currency: code, fingerprint: (await owner(`/api/app/payments/currency?to=${code}`)).fingerprint }, "PUT");
  const mailed = async (email, subject) => { for (let tries = 0; tries < 20 && !mailsTo(r, email).some(mail => mail.startsWith(subject)); tries++) await r.scheduled(); return mailsTo(r, email).filter(mail => mail.startsWith(subject)); };
  try {
    await connectStripe(r);
    await to("EUR");
    await twoServices(r);
    const talk = await owner("/api/app/event-types", { ...eventInput("talk"), title: "Talk", durationMinutes: 60, durationOptionsMinutes: [30, 60], slotIncrementMinutes: 60, postBookingRedirect: undefined });
    const price = (amountCents, half) => agent("payments.price_set", { id: talk.id, price: { amountCents, durationPrices: [{ durationMinutes: 30, amountCents: half }] } });
    await price(6000, 3000);
    await agent("event.publish", { id: talk.id });

    // Olga pays after her time was given up: the money goes back in euros, and the owner hears of it.
    const olga = await hold(r, "talk", "Olga"), session = r.sessionOf(olga.checkoutUrl);
    await r.stripeSays("checkout.session.expired", { id: session, object: "checkout.session", status: "expired" });
    const late = await r.settle(olga.checkoutUrl);
    assert.deepEqual([(await client(`/api/public/payments/${olga.returnToken}`)).state, stripe.calls("/v1/refunds").map(call => [call.payment_intent, call.amount])], ["unbookable", [[late.payment_intent, "6000"]]]);
    const { email: ownerEmail } = await r.db.prepare("SELECT email FROM operators WHERE removed_at IS NULL").first();
    assert.equal((await mailed(ownerEmail, "Payment refunded: €60.00")).length, 1);

    // Paul saw 60.00, and the price rises before he confirms: he is asked again and nothing is held.
    const book = "/api/public/book/salon/talk", week = new Date(r.now() + 12 * 86_400_000).toISOString().slice(0, 10), { slots } = await client(`${book}/availability?week=${week}&durationMinutes=60`);
    const choose = async (index, name, more, expected) => {
      const when = { startAt: slots[index].startAt, inviteeTimezone: "Europe/Berlin", durationMinutes: 60 }, { nonce } = await client(`${book}/selection`, when);
      return client(`${book}/confirm`, { nonce, ...when, name, email: `${name.toLowerCase()}@example.invalid`, answers: {}, shownCurrency: "eur", ...more }, expected);
    };
    await price(6500, 3000);
    assert.equal((await choose(0, "Paul", { shownPriceCents: 6000, shownPaymentCents: 6000 }, 409)).error.code, "payment_terms_changed");
    assert.equal(await r.db.prepare("SELECT id FROM payment_holds WHERE invitee_email_folded='paul@example.invalid'").first(), null);

    // Rosa buys a package in euros. Her address alone opens nothing, a mailed code does, and money given back ends it.
    const pack = await owner(`/api/app/event-types/${talk.id}/products`, { kind: "package", name: "Five talks", sessions: 5, amountCents: 25000, validityDays: 180, currency: "eur" });
    const bought = await client(`${book}/products/${pack.id}/purchase`, { email: "rosa@example.invalid", idempotencyKey: randomUUID(), currency: "eur" }), paid = await r.settle(bought.checkoutUrl);
    const ask = (code, expected) => client(`${book}/credit`, { email: "rosa@example.invalid", durationMinutes: 60, ...(code ? { code } : {}) }, expected);
    assert.equal((await ask(undefined, 409)).error.code, "credit_code_required");
    await client(`${book}/credit/code`, { email: "rosa@example.invalid" });
    const code = (await mailed("rosa@example.invalid", "Your code"))[0].match(/^Code: (\S+)$/mu)[1];
    const credit = await ask(code);
    assert.deepEqual([credit.discountCents, credit.dueNowCents, credit.currency], [6500, 0, "eur"]);
    await choose(1, "Rosa", { redemption: { code }, shownPriceCents: 6500, shownPaymentCents: 0 });
    const back = async cents => { await r.stripeSays("charge.refunded", { id: "ch_rosa", object: "charge", payment_intent: paid.payment_intent, currency: "eur", amount: 25000, amount_refunded: cents }); return (await owner("/api/app/payments/entitlements"))[0].returned; };
    assert.equal(await back(5000), "part");
    await ask(bought.code);
    assert.equal(await back(25000), "all");
    assert.equal((await ask(bought.code, 409)).error.code, "credit_expired");
    assert.equal((await r.db.prepare("SELECT state FROM bookings WHERE invitee_email='rosa@example.invalid'").first()).state, "confirmed", "a visit already booked stays");

    // Sven pays 65.00. Stripe's fee is found although its event never came, and one refund is one amount.
    const sven = await pay(r, await hold(r, "talk", "Sven")), { payment_intent_id: intent } = await r.db.prepare("SELECT payment_intent_id FROM booking_payments WHERE booking_id=?").bind(sven.id).first();
    stripe.fee(intent, 210, "eur");
    await r.db.prepare("UPDATE booking_payments SET paid_at=? WHERE booking_id=?").bind(new Date(Date.now() - 120_000).toISOString(), sven.id).run();
    await r.scheduled();
    assert.deepEqual((await sven.money()).reconciliation.filter(fact => fact.kind === "fee").map(fact => [fact.amountCents, fact.currency]), [[210, "eur"]]);
    const sameTry = randomUUID(), refund = (amountCents, expected) => owner(`/api/app/bookings/${sven.id}/refunds`, { amountCents, reason: "Late start", idempotencyKey: sameTry }, "POST", expected);
    assert.equal((await refund(500)).money.ledger.refundedCents, 500);
    assert.equal((await refund(900, 409)).error.code, "idempotency_key_reused");
    assert.equal((await refund(500)).money.ledger.refundedCents, 500);

    // He may move to a shorter, cheaper visit. After a change of currency the prices cannot be compared, and his length stays.
    const lengths = async () => (await client(`/api/public/manage/${sven.manage}/reschedule/availability?week=${week}`)).durationOptionsMinutes;
    assert.deepEqual(await lengths(), [30, 60]);
    await to("USD");
    assert.deepEqual(await lengths(), [60]);
    await client(`/api/public/manage/${sven.manage}/reschedule/selection`, { startAt: slots[3].startAt, inviteeTimezone: "Europe/Berlin", durationMinutes: 30 }, 400);
    assert.equal((await ask(bought.code, 409)).error.code, "credit_expired");
  } finally { await r.close(); }
});

contract(["PAY-005", "PAY-008", "BOOK-011"], "in euros, a receipt names the person who gives the visit, and a visit part paid before the move is never invoiced in full", async () => {
  const r = await moneyRuntime(), { agent, owner, client } = r;
  try {
    await connectStripe(r);
    await owner("/api/app/payments/currency", { currency: "EUR", fingerprint: (await owner("/api/app/payments/currency?to=EUR")).fingerprint }, "PUT");
    const { cut } = await twoServices(r);
    await agent("people.add", { handle: "noor", name: "Noor Haddad", timezone: "Europe/Berlin", title: "Barber", biography: "Cuts.", focusAreas: [], socialProof: [] });
    const { id } = await agent("event.create", { ...eventInput("shave"), title: "Shave", durationMinutes: 60, slotIncrementMinutes: 60, person: "noor" });
    await agent("payments.price_set", { id, price: { amountCents: 4000, durationPrices: [] } });
    await agent("event.publish", { id });

    // Mia is the first person here. Lea pays for a visit to Noor, and Max for one to Mia.
    const receipt = async email => { for (let tries = 0; tries < 20 && !mailsTo(r, email).some(mail => mail.startsWith("Receipt:")); tries++) await r.scheduled(); return mailsTo(r, email).find(mail => mail.startsWith("Receipt:")); };
    const lea = await pay(r, await hold(r, "shave", "Lea", "noor")), max = await pay(r, await hold(r, "cut", "Max"));
    assert.match(await receipt(lea.email), /^Receipt: €40\.00 paid to Noor Haddad$/mu);
    assert.doesNotMatch(await receipt(lea.email), /Mia Krause/u);
    assert.match(await receipt(max.email), /paid to Mia Krause$/mu);

    // Nia paid a deposit of 20.10 at the old service. The bill for the rest is the owner's, and the desk takes it.
    const week = new Date(r.now() + 17 * 86_400_000).toISOString().slice(0, 10), { slots } = await client(`/api/public/book/salon/cut/availability?week=${week}&durationMinutes=60`);
    const nia = (await owner("/api/app/bookings", { eventTypeId: cut.id, startAt: slots.at(-3).startAt, inviteeTimezone: "Europe/Berlin", name: "Nia", email: "nia@example.invalid", answers: {} })).id;
    // Dial 0.5.27 on the same store writes dollars wherever it names no currency. Here that never becomes an invoice.
    await assert.rejects(r.db.prepare("INSERT INTO payment_movements (id,booking_id,kind,amount_cents,status,actor_type,reason,account_id,idempotency_key,created_at,updated_at) VALUES (?1,?1,'invoice',6000,'pending','operator','Older Dial','acct_wirehost',?1,?2,?2)").bind(nia, new Date(r.now()).toISOString()).run());
    assert.equal((await owner(`/api/app/bookings/${nia}/money`)).invoiceOffer.currency, "eur");
    await r.db.prepare("UPDATE bookings SET imported=1 WHERE id=?").bind(nia).run();
    await r.db.prepare("INSERT INTO booking_answers (id,booking_id,question_key,question_label,question_kind,value_json,created_at) VALUES (?,?,'imported_payment','Paid before the move','textarea',?,?)")
      .bind(nia, nia, JSON.stringify("20.1 EUR through stripe, reference synthetic"), new Date(r.now()).toISOString()).run();
    assert.equal((await owner(`/api/app/bookings/${nia}/money`)).invoiceOffer, null);
    assert.deepEqual((await owner(`/api/app/bookings/${nia}/invoice`, { currency: "eur" }, "POST", 409)).error.details, ["paid_before_move"]);
    await age(r, nia);
    const { occurrence } = await agent("bookings.read", { id: nia }, "read"), date = occurrence.startAt.slice(0, 10);
    await agent("bookings.attendance", { id: nia, occurrenceId: occurrence.id, status: "attended", previousMarkedAt: null }, "attendance");
    const bill = async currency => (await agent("bookings.to_bill", { fromDate: date, throughDate: date, prices: [{ eventTypeId: cut.id, amount: "60" }], currency, taxable: false, dueInDays: 14 }, "read")).others.find(visit => visit.client === "Nia").reason;
    assert.deepEqual([await bill("EUR"), await bill("USD")], ["part_paid_before_move", "paid_before_move"]);
    const paidOn = new Date(r.now()).toISOString().slice(0, 10), take = amount => agent("desk_money.record", { id: nia, amount, currency: "EUR", paidOn, method: "cash", another: true }, "desk-money");
    await take("39.89");
    assert.equal(await bill("EUR"), "part_paid_at_desk", "one cent is still due");
    await take("0.01");
    assert.equal(await bill("EUR"), "desk_payment");
    assert.deepEqual(figures(await reported(r)), { revenue: 10000, fees: 0, refunds: 0, net: 10000 }, "money from before the move and from the desk is in no Stripe figure");
  } finally { await r.close(); }
});

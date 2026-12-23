import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { age, connectStripe, hold, mailsTo, moneyRuntime, pay, reported, twoServices } from "./money-week.mjs";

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
    const { invoice } = await owner(`/api/app/bookings/${ida}/invoice`, { currency: "eur" });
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

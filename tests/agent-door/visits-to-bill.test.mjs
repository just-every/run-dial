import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const zone = "Europe/Dublin", dayMs = 86_400_000;
const dateOf = instant => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(instant));
const inWords = date => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(date));
const person = (handle, name) => ({ handle, name, timezone: zone, title: "Physiotherapist", biography: "Sports injuries.", focusAreas: [], socialProof: [] });

contract(["BOOK-004", "BOOK-011", "PAY-008", "AGENT-001"],"an evening's visits become one bill each: what took place, for both people, and nothing else", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const call = (tool, args = {}, scope = "dial:write") => r.privateTool(`dial.${tool}`, { ...args, ...(scope === "dial:read" ? {} : { idempotency_key: randomUUID() }) }, scope);
  const ok = async (...given) => { const answer = await call(...given); assert.ok(!errorCode(answer) && answer.result.structuredContent, `${given[0]} ${JSON.stringify(answer.result ?? answer)}`); return answer.result.structuredContent; };
  try {
    await ok("profile.save", person("orla", "Orla Byrne"));
    await ok("people.add", person("declan", "Declan Roche"));
    const make = async (who, slug, title, durationMinutes) => {
      const { id } = await ok("event.create", { ...eventInput(slug), title, durationMinutes, minimumNoticeMinutes: 0, person: who });
      return id;
    };
    const first = await make("orla", "first", "First visit", 60), review = await make("declan", "review", "Short review", 20), other = await make("orla", "other", "Taping", 20);
    await ok("delivery.check");
    for (const id of [first, review, other]) await ok("event.publish", { id });
    // Two days from now at noon UTC, so the whole day lies on one date there.
    const noon = new Date(Date.now() + 2 * dayMs).setUTCHours(12, 0, 0, 0), at = minutes => new Date(noon + minutes * 60_000).toISOString();
    const book = async (eventTypeId, minutes, name) => {
      const { id } = await ok("bookings.create", { eventTypeId, startAt: at(minutes), inviteeTimezone: zone, name, email: `${name.toLowerCase().replace(" ", "+")}@example.invalid`, answers: {}, notify: false }, "dial:book");
      return { id, occurrenceId: (await ok("bookings.read", { id }, "dial:read")).occurrence.id };
    };
    const ada = await book(first, 0, "Ada Lane"), bo = await book(review, 0, "Bo"), cy = await book(first, 60, "Cy"), ed = await book(other, 120, "Ed"), flo = await book(review, 120, "Flo");
    await book(review, 60, "Di");
    // Two visits as a move leaves them: one paid at the old booking service, one whose event type did not come along.
    const gus = await book(first, 240, "Gus"), hal = await book(first, 300, "Hal");
    await r.db.prepare("UPDATE bookings SET imported=1 WHERE id IN (?,?)").bind(gus.id, hal.id).run();
    await r.db.prepare("UPDATE bookings SET event_type_id=NULL WHERE id=?").bind(hal.id).run();
    await r.db.prepare("INSERT INTO booking_answers (id,booking_id,question_key,question_label,question_kind,value_json,created_at) VALUES (?,?,'imported_payment','Paid before the move','textarea',?,?)")
      .bind(gus.occurrenceId, gus.id, JSON.stringify("80 EUR through stripe, reference synthetic"), new Date().toISOString()).run();
    // Ivy used one visit of her package. She paid for it when she bought the ten.
    const ivy = await book(first, 360, "Ivy"), at0 = new Date().toISOString(), row = name => name.toUpperCase().padEnd(26, "0");
    await r.db.prepare("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,created_at,updated_at) VALUES(?,?,'package','ten',10,70000,365,?,?)").bind(row("ten"), first, at0, at0).run();
    await r.db.prepare("INSERT INTO payment_entitlements(id,product_id,event_type_id,kind,sessions,balance,amount_cents,purchaser_email_folded,code_hash,purchase_key,account_id,state,expires_at,created_at,updated_at) VALUES(?,?,?,'package',10,9,70000,'ivy@example.invalid','hash-ivy','key-ivy','acct_synthetic','active','2099-01-01T00:00:00.000Z',?,?)").bind(row("ivy"), row("ten"), first, at0, at0).run();
    await r.db.prepare("INSERT INTO payment_redemptions(id,entitlement_id,booking_id,units,created_at,updated_at) VALUES(?,?,?,1,?,?)").bind(row("used"), row("ivy"), ivy.id, at0, at0).run();
    await ok("bookings.cancel", { ...flo, reason: "Cannot come", notify: false }, "dial:cancel");
    // Ada moves half an hour on the same day. The bill's reference must not move with it.
    await ok("bookings.reschedule", { ...ada, startAt: at(180), inviteeTimezone: zone, notify: false }, "dial:reschedule");
    let date = dateOf(at(0));
    const prices = [{ eventTypeId: first, amount: "80" }, { eventTypeId: review, amount: "35.5" }];
    const evening = () => ok("bookings.to_bill", { fromDate: date, throughDate: date, prices, currency: "EUR", taxable: false, dueInDays: 14 }, "dial:read");
    assert.deepEqual((await evening()).bills, [], "nothing is billed before it took place");

    // Age only the synthetic visits, then mark them through the real end-time gate.
    const aged = column => `${column}=strftime('%Y-%m-%dT%H:%M:%fZ',${column},'-3 days')`;
    await r.db.prepare(`UPDATE booking_occurrences SET ${["start_at", "end_at", "occupied_start_at", "occupied_end_at"].map(aged).join(",")},host_date=date(host_date,'-3 days')`).run();
    date = dateOf(new Date(noon - 3 * dayMs));
    const due = new Date(Date.parse(date) + 14 * dayMs).toISOString().slice(0, 10);
    const mark = (visit, status) => ok("bookings.attendance", { ...visit, status, previousMarkedAt: null }, "dial:attendance");
    await mark({ id: ada.id, occurrenceId: (await ok("bookings.read", { id: ada.id }, "dial:read")).occurrence.id }, "attended"); await mark(bo, "attended"); await mark(cy, "no_show"); await mark(ed, "attended"); await mark(gus, "attended"); await mark(hal, "attended"); await mark(ivy, "attended");
    const answer = await evening();
    const reference = `dial-visit-${ada.id}`;
    assert.deepEqual(answer.bills.find(bill => bill.reference === reference), {
      reference, source: { agreement: reference, revision: 1, title: `First visit, Ada Lane, ${inWords(date)}` },
      customer: { external_id: "ada:2b:lane_example.invalid", name: "Ada Lane", billing_email: "ada+lane@example.invalid" }, currency: "EUR",
      lines: [{ description: `First visit, 60 minutes, with Orla Byrne, ${inWords(date)}`, amount: "80.00", taxable: false }], total: "80.00", due_date: due,
    });
    assert.deepEqual(answer.bills.map(bill => [bill.customer.name, bill.total]).sort(), [["Ada Lane", "80.00"], ["Bo", "35.50"]]);
    assert.match(answer.bills.find(bill => bill.customer.name === "Bo").lines[0].description, /with Declan Roche/u);
    assert.deepEqual(answer.others.map(visit => [visit.client, visit.reason]).sort(), [["Cy", "no_show"], ["Di", "not_marked"], ["Ed", "no_price"], ["Flo", "cancelled"], ["Gus", "paid_before_move"], ["Hal", "no_event_type"], ["Ivy", "credit_used"]]);
    assert.match(answer.others.find(visit => visit.client === "Gus").paidBeforeMove, /^80 EUR/u);
    assert.ok(answer.others.find(visit => visit.client === "Flo").cancelledAt);
    assert.equal(answer.more, false);
    assert.deepEqual((await evening()).bills, answer.bills, "a repeat says the same");

    // PAY-008: Bo paid at the desk. Everything else in Dial that speaks of money, mail or work must stay as it was.
    const elsewhere = async () => JSON.stringify([await ok("reports.scheduling", { fromDate: date, throughDate: date, person: "declan" }, "dial:read"),
      ...await Promise.all(["booking_payments", "payment_movements", "payment_processor_facts", "delivery_outbox", "booking_history", "webhook_deliveries"].map(async table => (await r.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results))]);
    const before = await elsewhere(), refused = async (given, scope = "dial:desk-money") => errorCode(await call("desk_money.record", given, scope));
    const paid = { id: bo.id, amount: "20.5", currency: "EUR", paidOn: date, method: "cash" };
    assert.ok(await refused(paid, "dial:write"), "no older grant can write it");
    assert.equal(await refused({ ...paid, paidOn: dateOf(Date.now() + 2 * dayMs) }), "desk_money_in_future");
    assert.equal(await refused({ ...paid, amount: "0.00" }), "invalid_arguments");
    const { deskMoney: part } = await ok("desk_money.record", paid, "dial:desk-money");
    assert.deepEqual([part.amount, part.currency, part.paidOn, part.method, part.takenBackAt], ["20.50", "EUR", date, "cash", null]);
    assert.ok(part.recordedBy.operatorId); assert.match(part.recordedBy.reference, /^agent:/u);
    assert.equal(await refused(paid), "desk_money_recorded");
    const boIn = async () => (await evening()).others.find(visit => visit.client === "Bo");
    assert.deepEqual([(await boIn()).reason, (await boIn()).deskMoney.length], ["part_paid_at_desk", 1]);
    await ok("desk_money.record", { ...paid, amount: "15", method: "card_reader" }, "dial:desk-money");
    assert.equal((await boIn()).reason, "desk_payment");
    const twice = (await ok("desk_money.record", { ...paid, another: true }, "dial:desk-money")).deskMoney;
    const back = (await ok("desk_money.take_back", { id: twice.id }, "dial:desk-money")).deskMoney;
    assert.ok(back.takenBackAt);
    assert.equal((await ok("desk_money.take_back", { id: twice.id }, "dial:desk-money")).deskMoney.takenBackAt, back.takenBackAt, "taken back once");
    const drawer = await ok("desk_money.list", { fromDate: date, throughDate: date }, "dial:read");
    assert.deepEqual(drawer.totals, [{ currency: "EUR", method: "card_reader", payments: 1, amount: "15.00" }, { currency: "EUR", method: "cash", payments: 1, amount: "20.50" }]);
    assert.deepEqual(drawer.deskMoney.map(entry => [entry.client, entry.amount, Boolean(entry.takenBackAt)]).sort(), [["Bo", "15.00", false], ["Bo", "20.50", false], ["Bo", "20.50", true]]);
    assert.deepEqual([...new Set(drawer.deskMoney.map(entry => entry.person?.name))], ["Declan Roche"], "the list says whose visit was paid");
    assert.equal((await ok("bookings.read", { id: bo.id }, "dial:read")).deskMoney.length, 3);
    assert.equal(await elsewhere(), before, "no payment, revenue, mail, webhook or history came of it");
    // Gus had only paid a deposit before the move. The rest is still owed, until the desk takes it.
    await r.db.prepare("UPDATE booking_answers SET value_json=? WHERE id=?").bind(JSON.stringify("30.00 EUR through stripe, reference synthetic"), gus.occurrenceId).run();
    const gusIn = async () => (await evening()).others.find(visit => visit.client === "Gus");
    assert.deepEqual([(await gusIn()).reason, (await gusIn()).paidBeforeMove], ["part_paid_before_move", "30.00 EUR through stripe, reference synthetic"]);
    await ok("desk_money.record", { id: gus.id, amount: "50", currency: "EUR", paidOn: date, method: "cash" }, "dial:desk-money");
    assert.equal((await gusIn()).reason, "desk_payment");
    // A redeemed visit must not be offered again on the booking page when the host sets a price.
    await ok("payments.price_set", { id: first, price: { amountCents: 8000, durationPrices: [] } });
    const money = async id => (await (await r.api(`/api/app/bookings/${id}/money`)).json());
    assert.equal((await money(ada.id)).invoiceOffer.priceCents, 8000);
    assert.equal((await money(ivy.id)).invoiceOffer, null);
    const refusedInvoice = await r.api(`/api/app/bookings/${ivy.id}/invoice`, { method: "POST", body: "{}" });
    assert.equal(refusedInvoice.status, 409);
    assert.deepEqual((await refusedInvoice.json()).error.details, ["credit_used"]);
    // The owner's own list says whose visit each one is.
    const post = async (path, body) => assert.equal((await r.api(path, { method: "POST", headers: { "X-Dial-Copy-Report": "1" }, body: JSON.stringify(body) })).status, 200, path);
    await post(`/api/app/event-types/${first}/copy-report`, { url: `${r.origin}/book/orla/first` });
    await post("/api/app/host-setup/complete", {});
    const list = (await (await r.api("/app/bookings")).text()).replaceAll("<!-- -->", "");
    assert.match(list, /Short review · Declan Roche/u);
    const page = (await (await r.api(`/app/bookings/${bo.id}`)).text()).replaceAll("<!-- -->", "");
    assert.match(page, new RegExp(`Written down as paid at the desk.*15\\.00 EUR, card reader at the desk, ${date}.*<s>20\\.50 EUR, cash, ${date}</s> \\(taken back\\)`, "su"));
  } finally { await r.close(); }
});

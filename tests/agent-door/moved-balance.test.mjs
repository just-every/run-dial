import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { capture } from "../move-in/clinic/company.mjs";
import { day, saved } from "./csv-calendar.mjs";
import { age } from "./money-week.mjs";
import { reportRuntime } from "./report-runtime.mjs";

/** These three never gave an email address. */
const quiet = ["Quiet", "Hush", "Untyped"], address = who => quiet.includes(who) ? "" : `${who.toLowerCase()}@example.invalid`;

/** An old account in the CSV templates, with `paid` as an owner writes it. */
const templates = paid => saved("ines", "Ines", Object.keys(paid).map((who, n) => ({ id: `a${n}`, on: day(n), who, email: address(who), paid: paid[who] })));

/** A Calendly capture whose invitees carry these payment objects, which Calendly fills and nobody checks. */
function calendly(payments) {
  const list = Object.keys(payments).map((name, n) => ({ ref: `soren-paid${n}`, host: "soren", type: ["Typeless", "Untyped"].includes(name) ? "deleted" : "posture", name, email: address(name), day: day(n), time: "14:00", zone: "Europe/London" }));
  const files = capture("soren", list, { capturedAt: new Date().toISOString() }).map(({ name, bytes }) => ({ name, text: bytes.toString("utf8") }));
  const manifest = files.find(file => file.name === "manifest.json"), listed = JSON.parse(manifest.text);
  for (const file of files.filter(item => item.name.startsWith("invitees"))) {
    const page = JSON.parse(file.text);
    for (const row of page.collection) if (payments[row.name]) row.payment = { external_id: "ch_synthetic", provider: "stripe", terms: null, successful: true, ...payments[row.name] };
    file.text = JSON.stringify(page);
    Object.assign(listed.files.find(item => item.name === file.name), { size: Buffer.byteLength(file.text), sha256: createHash("sha256").update(file.text).digest("hex") });
  }
  manifest.text = JSON.stringify(listed);
  return files;
}

contract(["BOOK-011", "PAY-008", "DATA-003", "AGENT-001"], "after a move an attended visit is settled, part paid or unknown, by what came in and never by a guess", async () => {
  const mails = [], r = await reportRuntime({ async interceptMail(request) { mails.push(await request.json()); } });
  r.release();
  const ok = async (tool, args, scope = "read") => {
    const answer = await r.privateTool(`dial.${tool}`, scope === "read" ? args : { ...args, idempotency_key: randomUUID() }, `dial:${scope}`);
    assert.ok(!errorCode(answer) && answer.result?.structuredContent, `${tool} ${JSON.stringify(answer.result ?? answer)}`);
    return answer.result.structuredContent;
  };
  const moveIn = async (files, person) => {
    const { jobId, fingerprint } = await ok("move_in.prepare", { files, person }, "move-in");
    let step; for (let n = 0; n < 30 && step?.state !== "completed"; n++) step = await ok("move_in.apply", { jobId, fingerprint }, "move-in");
    assert.equal(step.state, "completed");
  };
  try {
    const old = { Whole: "80.00 EUR", Deposit: "20.1 EUR", Pounds: "30.00 GBP", More: "95.50 EUR", Silent: "", Zero: "0.00 EUR", Missed: "30.00 EUR", Quiet: "30.00 EUR", Hush: "" };
    await moveIn(templates(old));
    await ok("people.add", { handle: "soren", name: "Soren", title: "Physio", biography: "Backs.", timezone: "Europe/Copenhagen", focusAreas: [], socialProof: [] }, "write");
    await moveIn(calendly({ Number: { amount: 45.5, currency: "EUR" }, Lower: { amount: 45.5, currency: "eur" }, Null: { amount: null, currency: "EUR" }, Bare: {}, Coinless: { amount: 45.5 }, Nothing: { amount: 0, currency: "EUR" },
      Thousandth: { amount: 79.999, currency: "EUR" }, Typeless: { amount: 80, currency: "EUR" }, Failed: { amount: 80, currency: "EUR", successful: false }, Untyped: null }), "soren");

    const visits = Object.fromEntries((await Promise.all(["ines", "soren"].map(person => ok("bookings.list", { person, limit: 50 })))).flatMap(page => page.bookings).map(visit => [visit.inviteeName, visit]));
    for (const [name, { id }] of Object.entries(visits)) {
      await age(r, id);
      const { occurrence } = await ok("bookings.read", { id });
      await ok("bookings.attendance", { id, occurrenceId: occurrence.id, status: name === "Missed" ? "no_show" : "attended", previousMarkedAt: null }, "attendance");
    }
    const [mine, his] = ["Whole", "Number"].map(name => ({ eventTypeId: visits[name].eventTypeId, amount: "80" }));
    const read = (more = {}) => ok("bookings.to_bill", { fromDate: day(-30), throughDate: day(-20), prices: [mine, his], currency: "EUR", taxable: false, dueInDays: 14, ...more });
    const of = (answer, name) => answer.others.find(visit => visit.client === name);
    const brief = (answer, name) => { const { reason, balance } = of(answer, name); return [reason, balance.state, balance.remaining, balance.needsPerson.length]; };

    const first = await read();
    assert.deepEqual(Object.fromEntries(first.others.filter(visit => visit.balance).map(visit => [visit.client, brief(first, visit.client)])), {
      Whole: ["paid_before_move", "settled", "0.00", 0], More: ["paid_before_move", "settled", "0.00", 1],
      Deposit: ["part_paid_before_move", "part_paid", "59.90", 1], Number: ["part_paid_before_move", "part_paid", "34.50", 1], Lower: ["paid_before_move", "part_paid", "34.50", 1],
      Pounds: ["paid_before_move", "unknown", null, 1], Null: ["paid_before_move", "unknown", null, 1], Bare: ["paid_before_move", "unknown", null, 1], Coinless: ["paid_before_move", "unknown", null, 1],
      Nothing: ["part_paid_before_move", "unknown", null, 1], Thousandth: ["paid_before_move", "unknown", null, 1], Typeless: ["paid_before_move", "unknown", null, 1],
      Quiet: ["part_paid_before_move", "part_paid", "50.00", 2], Untyped: ["no_event_type", "unknown", null, 3],
    });
    assert.deepEqual(of(first, "Deposit").balance, { state: "part_paid", price: "80.00", currency: "EUR", received: [{ from: "old_service", amount: "20.10", currency: "EUR" }], remaining: "59.90",
      needsPerson: ["59.90 EUR is open on the price you gave. Ask the owner whether to charge it."], reference: `dial-visit-${visits.Deposit.id}` });
    assert.deepEqual(of(first, "Pounds").balance.received, [{ from: "old_service", amount: "30.00", currency: "GBP" }]);
    assert.deepEqual(of(first, "Null").balance.received, [{ from: "old_service", amount: null, currency: null }]);
    assert.deepEqual([of(first, "Typeless").balance.price, of(first, "Missed").reason, of(first, "Missed").balance], [null, "no_show", undefined]);
    assert.match(of(first, "Missed").paidBeforeMove, /^30\.00 EUR/u);
    // What the old record leaves out is said to be missing, not written down as a sum.
    for (const [name, says] of [["Bare", /amount/u], ["Null", /amount.*EUR/u], ["Coinless", /45\.5.*currency/u]]) {
      const words = of(first, name).paidBeforeMove;
      assert.match(words, says); assert.match(words, /through stripe, reference ch_synthetic/u); assert.doesNotMatch(words, /undefined|null/u);
    }

    // An old record without a payment still makes a bill, unchanged, and the answer says what it does not prove.
    assert.deepEqual(first.bills.map(bill => [bill.customer.name, bill.total]).sort(), [["Failed", "80.00"], ["Hush", "80.00"], ["Silent", "80.00"], ["Zero", "80.00"]]);
    assert.deepEqual(Object.keys(first.bills[0]).sort(), ["currency", "customer", "due_date", "lines", "reference", "source", "total"]);
    assert.deepEqual(first.movedIn.bills.map(bill => bill.reference).sort(), first.bills.map(bill => bill.reference).sort());

    // Without an address somebody hands the bill over, also one for an open rest. The old service is looked at first.
    const byHand = name => ({ reference: `dial-visit-${visits[name].id}`, client: visits[name].client, name, phone: null });
    assert.match(visits.Quiet.client, /^no-email:/u);
    assert.deepEqual(first.byHand.bills, [byHand("Hush")]);
    assert.deepEqual(first.movedIn.bills.find(bill => bill.name === "Hush"), { reference: byHand("Hush").reference, name: "Hush" });
    assert.match(first.movedIn.next, /before you pass these bills on or have the desk hand one over/u);
    assert.deepEqual(Object.fromEntries(first.others.filter(visit => visit.byHand).map(visit => [visit.client, visit.byHand])), { Quiet: byHand("Quiet"), Untyped: byHand("Untyped") });
    assert.match(of(first, "Quiet").balance.needsPerson[1], /no email address.*have the desk hand it over/u);
    const untyped = of(first, "Untyped").balance;
    assert.deepEqual([untyped.received, untyped.reference], [[], byHand("Untyped").reference]);
    assert.match(untyped.needsPerson[0], /states no payment.*does not prove.*before a bill is written/u);
    assert.deepEqual(await read(), first, "a repeat says the same");

    // Without a price nothing is settled, whatever came in. Tax is asked about and never counted.
    assert.deepEqual(brief(await read({ prices: [his] }), "Whole"), ["paid_before_move", "unknown", null, 1]);
    const taxed = await read({ taxable: true });
    assert.deepEqual([brief(taxed, "Whole"), brief(taxed, "Deposit")], [["paid_before_move", "settled", "0.00", 1], ["part_paid_before_move", "part_paid", "59.90", 2]]);
    assert.match(of(taxed, "Whole").balance.needsPerson[0], /no tax/u);

    // The desk takes more. Only money in the price's own currency closes what is open.
    const paidOn = new Date().toISOString().slice(0, 10), take = async (name, amount, currency = "EUR") => (await ok("desk_money.record", { id: visits[name].id, amount, currency, paidOn, method: "cash" }, "desk-money")).deskMoney.id;
    const wrong = await take("Deposit", "59.90");
    assert.deepEqual(brief(await read(), "Deposit"), ["desk_payment", "settled", "0.00", 0]);
    await ok("desk_money.take_back", { id: wrong }, "desk-money");
    assert.deepEqual(of(await read(), "Deposit"), of(first, "Deposit"), "taken back, the rest is open again");
    await take("Deposit", "59.89"); await take("Pounds", "80"); await take("Null", "20"); await take("Silent", "20", "USD"); await take("Typeless", "5"); await take("Quiet", "50"); await take("Hush", "30");
    const later = await read();
    assert.deepEqual(brief(later, "Deposit"), ["part_paid_at_desk", "part_paid", "0.01", 1], "one cent is still open");
    assert.deepEqual(of(later, "Deposit").balance.received, [{ from: "old_service", amount: "20.10", currency: "EUR" }, { from: "desk", amount: "59.89", currency: "EUR" }]);
    assert.deepEqual(brief(later, "Pounds"), ["paid_before_move", "settled", "0.00", 1], "the desk covered the price, and the pounds came on top");
    assert.deepEqual(brief(later, "Null"), ["paid_before_move", "unknown", null, 1]);
    assert.deepEqual(brief(later, "Silent"), ["part_paid_at_desk", "unknown", null, 2], "the old record still states no payment");
    assert.deepEqual([brief(later, "Quiet"), of(later, "Quiet").byHand], [["desk_payment", "settled", "0.00", 0], undefined], "nothing is left to hand over");
    assert.deepEqual([brief(later, "Hush"), of(later, "Hush").byHand], [["part_paid_at_desk", "part_paid", "50.00", 3], byHand("Hush")]);
    assert.deepEqual(brief(later, "Typeless"), ["paid_before_move", "unknown", null, 1]);
    assert.deepEqual(await read(), later);

    // The old service shows a payment only in a later export, when the visit is already over. The visit is not billed any more.
    await moveIn(templates({ ...old, Zero: "80.00 EUR" }), "ines");
    const seen = await read();
    assert.deepEqual(brief(seen, "Zero"), ["paid_before_move", "settled", "0.00", 0]);
    assert.ok(!seen.bills.some(bill => bill.customer.name === "Zero"));

    // Price a real imported event. Neither a missing payment nor a recorded one authorizes a full invoice.
    await ok("payments.price_set", { id: mine.eventTypeId, price: { amountCents: 8000, durationPrices: [] } }, "write");
    for (const [name, reason] of [["Silent", "check_old_service"], ["Zero", "paid_before_move"], ["Deposit", "paid_before_move"], ["Whole", "paid_before_move"]]) {
      const { id } = visits[name];
      assert.equal((await ok("payments.booking_money", { id })).invoiceOffer, null);
      const result = await r.api(`/api/app/bookings/${id}/invoice`, { method: "POST", body: "{}" });
      assert.equal(result.status, 409);
      assert.deepEqual((await result.json()).error.details, [reason]);
    }

    const written = await r.db.prepare("SELECT (SELECT count(*) FROM delivery_outbox) AS mail,(SELECT count(*) FROM payment_movements) AS movements,(SELECT count(*) FROM booking_payments) AS payments").first();
    assert.deepEqual([written, mails, r.calls], [{ mail: 0, movements: 0, payments: 0 }, [], []], "nobody was billed, charged or written to");
  } finally { await r.close(); }
});

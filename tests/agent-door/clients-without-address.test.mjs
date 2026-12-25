import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const zone = "Europe/London", dayMs = 86_400_000, address = name => `${name.toLowerCase()}@example.invalid`;

contract(["BOOK-009", "BOOK-012", "NOTIFY-003", "CLIENT-001"], "a practice runs its week with clients who have no email address, one who wants no reminders, and two visits at one time", async () => {
  const mail = [];
  const r = await reportRuntime({ interceptMail: async request => {
    const message = await request.json();
    mail.push([message.personalizations[0].to[0].email, message.subject.split(":")[0]]);
  } });
  r.release();
  const call = (tool, args = {}, scope = "dial:write") => r.privateTool(`dial.${tool}`, { ...args, ...(scope === "dial:read" ? {} : { idempotency_key: randomUUID() }) }, scope);
  const ok = async (...given) => { const answer = await call(...given); assert.ok(!errorCode(answer) && answer.result.structuredContent, `${given[0]} ${JSON.stringify(answer.result ?? answer)}`); return answer.result.structuredContent; };
  const refused = async (...given) => { const answer = await call(...given); assert.ok(errorCode(answer), `${given[0]} was not refused`); return JSON.stringify(answer.result ?? answer); };
  const owner = async (path, body) => { const response = await r.api(`/api/app/${path}`, { method: "POST", body: JSON.stringify(body) }); assert.ok(response.ok, `${path} HTTP ${response.status}`); return response.json(); };
  const to = name => mail.filter(([given]) => given === address(name)).map(([, subject]) => subject);
  const until = async (what, done) => { for (let wait = 0; wait < 80; wait++) { if (await done()) return; await new Promise(resolve => setTimeout(resolve, 250)); } assert.fail(what); };
  try {
    await ok("profile.save", { handle: "nora", name: "Nora Quist", timezone: zone, title: "Physiotherapist", biography: "At Mill Lane.", focusAreas: [], socialProof: [] });
    const { id: eventTypeId } = await ok("event.create", { ...eventInput("visit"), title: "Visit", durationMinutes: 60, minimumNoticeMinutes: 0 });
    await ok("delivery.check");
    await ok("event.publish", { id: eventTypeId });
    const noon = new Date(Date.now() + 2 * dayMs).setUTCHours(12, 0, 0, 0), at = (hours, days = 0) => new Date(noon + hours * 3_600_000 + days * dayMs).toISOString();
    const visit = (name, startAt, more = {}) => ({ eventTypeId, startAt, inviteeTimezone: zone, name, answers: {}, ...more });
    const book = async (...given) => { const made = await ok("bookings.create", visit(...given), "dial:book"); return { ...made, target: { id: made.id, occurrenceId: made.occurrence.id } }; };
    const list = async query => (await ok("bookings.list", { limit: 100, ...query }, "dial:read")).bookings;

    // Two people with one name are never taken for one. The desk is told that nobody hears of these visits.
    const ana = await book("Ana", at(0), { email: address("Ana") });
    const mary = await book("Mary Lane", at(1), { phone: "+44 20 7946 0101" });
    assert.match(mary.client, /^no-email:[0-9a-z]{26}$/u);
    assert.match(mary.notices.hearsNothing, /Somebody has to tell them/u);
    const unclear = await refused("bookings.create", visit("mary lane", at(2), { phone: "+44 20 7946 0102" }), "dial:book");
    assert.ok(unclear.includes("client_unclear") && unclear.includes(mary.client));
    const other = await book("Mary Lane", at(2), { phone: "+44 20 7946 0102", newClient: true });
    assert.notEqual(other.client, mary.client);
    const again = await book("Mary Lane", at(3), { email: mary.client });
    assert.equal(again.client, mary.client);
    assert.deepEqual((await ok("clients.list", {}, "dial:read")).clients.filter(client => client.name === "Mary Lane").map(client => [client.email, client.client]).sort(),
      [[null, mary.client], [null, other.client]].sort());

    // She is moved and cancelled like anybody, and the answer says again who must tell her.
    const moved = await ok("bookings.reschedule", { ...again.target, startAt: at(4), inviteeTimezone: zone }, "dial:reschedule");
    assert.ok(moved.notices.hearsNothing);
    const off = await ok("bookings.cancel", { id: again.id, occurrenceId: (await ok("bookings.read", { id: again.id }, "dial:read")).occurrence.id, reason: "She rang." }, "dial:cancel");
    assert.ok(off.notices.hearsNothing);

    // Online the address stays required.
    const visitor = async (path, body) => r.request(`${r.origin}/api/public/book/nora/visit${path}`, { method: "POST", headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.61" }, body: JSON.stringify(body) });
    const choice = { startAt: at(5), inviteeTimezone: zone }, { nonce } = await (await visitor("/selection", choice)).json();
    for (const email of [undefined, "", mary.client]) assert.ok((await visitor("/confirm", { ...choice, nonce, name: "Gwen", email, answers: {} })).status >= 400);

    // Cora wants no reminders. Her confirmation still goes. A second visit at her hour is refused until it is on purpose.
    const reminders = async id => (await r.db.prepare("SELECT state, last_error_code AS code FROM delivery_outbox WHERE booking_id=? AND kind='reminder' AND json_extract(payload_json,'$.recipientRole')='invitee'").bind(id).all()).results;
    assert.ok((await reminders(ana.id)).some(row => row.state === "pending"));
    const cora = await book("Cora", at(6), { email: address("Cora") });
    await ok("clients.reminders", { email: address("Cora"), wanted: false });
    const second = await book("Cora", at(7), { email: address("Cora") });
    for (const { id } of [cora, second]) assert.ok((await reminders(id)).every(row => row.state !== "pending"), "no reminder waits for her");
    // What she wants and a visit at rest do not undo each other.
    for (const [rest, wanted] of [[true, true], [false, false]]) {
      const steps = [() => ok("bookings.rest_reminders", { ...second.target, rest }), () => ok("clients.reminders", { email: address("Cora"), wanted })];
      for (const step of rest ? steps : steps.reverse()) await step();
      assert.ok((await reminders(second.id)).every(row => row.state !== "pending"), "at rest or unwanted, nothing waits");
    }
    assert.match(await refused("bookings.create", visit("Mary Lane", at(7), { email: other.client }), "dial:book"), /slot_/u);
    const beside = await book("Mary Lane", at(7), { email: other.client, besideAnother: true });
    assert.deepEqual(beside.beside.map(row => row.id), [second.id]);
    await until("the confirmations", () => to("Ana").length === 1 && to("Cora").length === 2);
    assert.deepEqual([to("Ana"), to("Cora")], [["Confirmed"], ["Confirmed", "Confirmed"]]);

    // Age only the synthetic visits. Gil was seen beside Ana and is written down afterwards.
    const aged = column => `${column}=strftime('%Y-%m-%dT%H:%M:%fZ',${column},'-3 days')`;
    await r.db.prepare(`UPDATE booking_occurrences SET ${["start_at", "end_at", "occupied_start_at", "occupied_end_at"].map(aged).join(",")},host_date=date(host_date,'-3 days')`).run();
    const gil = visit("Gil", at(0, -3), { phone: "+44 20 7946 0104", alreadyTookPlace: true });
    assert.match(await refused("bookings.create", gil, "dial:book"), /dial_booking/u);
    const written = await book("Gil", at(0, -3), { phone: "+44 20 7946 0104", alreadyTookPlace: true, besideAnother: true });
    assert.deepEqual(written.beside.map(row => row.id), [ana.id]);
    for (const row of await list()) if (row.state !== "cancelled") await ok("bookings.attendance", { id: row.id, occurrenceId: row.occurrence.id, status: row.id === cora.id ? "no_show" : "attended", previousMarkedAt: null }, "dial:attendance");

    // The practice takes euros. An invoice goes out by mail alone, so it is offered for Ana and not for Gil.
    const { fingerprint } = await (await r.api("/api/app/payments/currency?to=EUR")).json();
    assert.ok((await r.api("/api/app/payments/currency", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currency: "EUR", fingerprint }) })).ok);
    await ok("payments.price_set", { id: eventTypeId, price: { amountCents: 6000, durationPrices: [] } });
    const invoiceFor = async ({ id }) => (await ok("payments.booking_money", { id }, "dial:read")).invoiceOffer;
    assert.deepEqual([await invoiceFor(ana), await invoiceFor(written)], [{ priceCents: 6000, currency: "eur", taxRequired: false }, null]);

    const byHand = await r.api(`/api/app/bookings/${written.id}/invoice`, { method: "POST", body: JSON.stringify({ currency: "eur" }) });
    assert.equal(byHand.status, 409);
    const { error } = await byHand.json();
    assert.deepEqual(error.details, ["no_address"]);
    assert.match(error.message, /no email address.*desk/u);

    // Gil paid in cash. Whoever has no address gets a bill by hand.
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(at(0, -3)));
    await ok("desk_money.record", { id: written.id, amount: "60", currency: "EUR", paidOn: date, method: "cash" }, "dial:desk-money");
    const drawer = await ok("desk_money.list", { fromDate: date, throughDate: date }, "dial:read"), noted = (await ok("bookings.read", { id: written.id }, "dial:read")).deskMoney;
    assert.deepEqual([drawer.totals, noted.map(entry => [entry.amount, entry.currency])], [[{ currency: "EUR", method: "cash", payments: 1, amount: "60.00" }], [["60.00", "EUR"]]]);
    const bills = () => ok("bookings.to_bill", { fromDate: date, throughDate: date, prices: [{ eventTypeId, amount: "60" }], currency: "EUR", taxable: false, dueInDays: 14 }, "dial:read");
    const evening = await bills(), reference = ({ id }) => `dial-visit-${id}`;
    assert.deepEqual(evening.bills.map(bill => [bill.reference, bill.total]).sort(), [ana, mary, other, second, beside].map(row => [reference(row), "60.00"]).sort());
    assert.deepEqual(evening.byHand.bills.map(bill => bill.reference).sort(), [mary, other, beside].map(reference).sort());
    assert.ok(evening.bills.every(bill => !JSON.stringify(bill.customer.billing_email ?? "").includes("no-email")));
    assert.deepEqual(evening.others.map(row => [row.bookingId, row.reason]).sort(), [[again.id, "cancelled"], [cora.id, "no_show"], [written.id, "desk_payment"]].sort());

    // One Mary gives an address later and keeps her visits. The other is erased, and nothing of her is left.
    await ok("clients.set_email", { client: mary.client, email: address("Mary") });
    const history = await ok("clients.history", { email: address("Mary") }, "dial:read");
    assert.deepEqual([history.email, history.totalCount], [address("Mary"), 2]);
    const preview = await owner("privacy/preview", { email: other.client });
    await owner("privacy/erase", { email: other.client, confirmation: preview.confirmation, expiresAt: preview.expiresAt });
    assert.deepEqual((await list()).map(row => row.id).sort(), [ana, mary, again, cora, second, written].map(row => row.id).sort());
    const tables = (await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND substr(name,1,3)<>'_cf'").all()).results;
    for (const { name } of tables) {
      const rows = JSON.stringify((await r.db.prepare(`SELECT * FROM "${name}"`).all()).results);
      assert.ok(!rows.includes(other.client) && !rows.includes("442079460102"), `${name} still knows her`);
    }
    assert.ok(mail.every(([given]) => given.includes("@")), "no mail ever went to a reference");
    assert.deepEqual(to("Mary"), [], "nothing is sent about visits from before she had an address");
  } finally { await r.close(); }
});

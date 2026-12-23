import assert from "node:assert/strict";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, capacityFixture, monday, plus, zone } from "./capacity-fixture.mjs";

const person = name => ({ name, email: `${name.toLowerCase()}@example.invalid` });

contract(["BOOK-010", "REQUEST-003", "AGENT-001"], "one read says that people outside booked and which of them wait, without a word about them", async () => {
  const r = await capacityFixture();
  try {
    const since = new Date(Date.now() - 60_000).toISOString();
    const read = async (from = since) => (await r.ok("outside.list", { since: from }, "events:read")).events;
    const summary = events => events.map(event => [event.kind, event.waits, event.open.args.id]);

    // A stranger's first booking is news. What the company, its agent or its own staff book is not.
    const first = await r.visitor(at(monday, "09:00"), person("Ngaio"));
    await r.book(at(plus(monday, 1), "09:00"), person("Phoned"));
    await r.visitor(at(plus(monday, 2), "09:00"), { name: "Owner", email: r.email });
    assert.deepEqual(summary(await read()), [["booked", true, first.bookingReference]]);

    // The same person again, and a move of their own, need nobody: Dial has confirmed both.
    const again = await r.visitor(at(plus(monday, 3), "09:00"), person("Ngaio"));
    const manage = `${r.origin}/api/public/manage/${first.manageUrl.split("/").at(-1)}/reschedule`;
    const post = async (path, body) => (await r.request(manage + path, { method: "POST", body: JSON.stringify({ startAt: at(monday, "10:30"), inviteeTimezone: zone, ...body }),
      headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.45" } })).json();
    await post("", { nonce: (await post("/selection")).nonce });
    const events = await read();
    assert.deepEqual(summary(events), [["booked", true, first.bookingReference], ["booked", false, again.bookingReference], ["changed", false, first.bookingReference]]);
    assert.doesNotMatch(JSON.stringify(events), /ngaio|example\.invalid/i);
    assert.match(JSON.stringify(await r.ok(events[0].open.tool.replace("dial.", ""), events[0].open.args, "dial:read")), /ngaio@example\.invalid/);

    // Reading on from the last one repeats nothing older, and no other grant opens the read.
    assert.deepEqual(summary(await read(events.at(-1).at)), summary(events.slice(-1)));
    assert.equal(errorCode(await r.call("outside.list", { since }, "dial:read")), "insufficient_scope");

    // A package that Stripe confirmed is news too; one that nobody paid is not. Only a buyer who is new here waits.
    const { db } = r, now = new Date().toISOString(), id = name => name.toUpperCase().padEnd(26, "0");
    await db.prepare("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,created_at,updated_at) VALUES(?,?,'package','ten',10,85000,365,?,?)").bind(id("ten"), r.event.id, now, now).run();
    for (const [name, state] of [["ngaio", "active"], ["buyer", "active"], ["unpaid", "pending"]]) await db.prepare("INSERT INTO payment_entitlements(id,product_id,event_type_id,kind,sessions,balance,amount_cents,purchaser_email_folded,code_hash,purchase_key,account_id,state,expires_at,created_at,updated_at) VALUES(?,?,?,'package',10,10,85000,?,?,?,'acct_synthetic',?,'2099-01-01T00:00:00.000Z',?,?)")
      .bind(id(name), id("ten"), r.event.id, `${name}@example.invalid`, `hash-${name}`, `key-${name}`, state, now, now).run();
    const sales = (await read()).filter(event => event.kind === "paid");
    assert.deepEqual(sales.map(event => [event.id, event.waits]).sort(), [[id("buyer"), true], [id("ngaio"), false]]);
    assert.match(JSON.stringify(await r.ok(sales[0].open.tool.replace("dial.", ""), sales[0].open.args, "dial:read")), /buyer@example\.invalid/);
  } finally { await r.close(); }
});

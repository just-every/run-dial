import assert from "node:assert/strict";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";

contract("PAY-004", "a buyer who comes back from Stripe reads what was confirmed, and nothing that names the buyer", async () => {
  const runtime = await bookingRuntime();
  try {
    const { eventId } = await runtime.data("/__fixtures/setup", {}), at = "2026-03-05T12:00:00.000Z", product = "TEN".padEnd(26, "0");
    await runtime.db.prepare("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,created_at,updated_at) VALUES(?,?,'package','ten',10,85000,365,?,?)").bind(product, eventId, at, at).run();
    for (const [name, state, balance] of [["paid", "active", 10], ["left", "pending", 0], ["gone", "erased", 0]]) await runtime.db.prepare("INSERT INTO payment_entitlements(id,product_id,event_type_id,kind,sessions,balance,amount_cents,purchaser_email_folded,code_hash,purchase_key,checkout_session_id,account_id,state,expires_at,created_at,updated_at) VALUES(?,?,?,'package',10,?,85000,?,?,?,?,'acct_synthetic',?,'2027-03-10T15:00:00.000Z',?,?)")
      .bind(name.toUpperCase().padEnd(26, "0"), product, eventId, balance, `${name}@example.test`, `hash-${name}`, `key-${name}`, `cs_test_${name}`, state, at, at).run();
    const { slug } = await runtime.data(`/api/app/event-types/${eventId}`), { handle } = await runtime.data("/api/app/profile");
    const back = async session => { const response = await runtime.api(`/api/public/book/${handle}/${slug}/purchases/${session}`, { headers: { cookie: "" } }); return { status: response.status, body: await response.json() }; };
    const done = await back("cs_test_paid"), waiting = await back("cs_test_left");
    assert.deepEqual([done.status, done.body.name, done.body.state, done.body.balance], [200, "ten", "active", 10]);
    assert.deepEqual([waiting.status, waiting.body.state, waiting.body.balance], [200, "pending", 0], "coming back is not a payment");
    assert.ok(!JSON.stringify(done.body).includes("example.test"));
    for (const session of ["cs_test_gone", "cs_test_other"]) assert.equal((await back(session)).status, 404);
  } finally { await runtime.close(); }
});

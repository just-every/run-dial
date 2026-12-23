import assert from "node:assert/strict";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";

contract(["REPORT-001", "PAY-004", "PAY-006"], "a sold package counts as money once, when it is paid, and a coupon or an unpaid purchase never does", async () => {
  const runtime = await bookingRuntime();
  try {
    const { eventId } = await runtime.data("/__fixtures/setup", {});
    const bought = "2026-03-05T12:00:00.000Z", id = name => name.toUpperCase().padEnd(26, "0");
    const product = (name, kind, cents, coupon = 0) => runtime.db.prepare("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,is_coupon,created_at,updated_at) VALUES(?,?,?,?,10,?,365,?,?,?)").bind(id(name), eventId, kind, name, cents, coupon, bought, bought).run();
    const credit = (name, of, kind, state, cents, coupon = 0) => runtime.db.prepare("INSERT INTO payment_entitlements(id,product_id,event_type_id,kind,sessions,balance,amount_cents,purchaser_email_folded,code_hash,purchase_key,checkout_session_id,account_id,state,expires_at,created_at,updated_at,is_coupon) VALUES(?,?,?,?,10,10,?,?,?,?,?,'acct_synthetic',?,'2027-03-10T15:00:00.000Z',?,?,?)")
      .bind(id(name), id(of), eventId, kind, cents, `${name}@example.test`, `hash-${name}`, `key-${name}`, `cs_${name}`, state, bought, bought, coupon).run();
    await product("ten", "package", 85_000); await product("card", "gift", 5_000); await product("monthly", "membership", 9_000); await product("rest", "package", 9_500, 1);
    await credit("paid", "ten", "package", "active", 85_000); await credit("left", "ten", "package", "pending", 85_000);
    await credit("gave", "card", "gift", "active", 5_000); await credit("member", "monthly", "membership", "active", 9_000); await credit("old", "rest", "package", "active", 9_500, 1);
    // Stripe's event came the next day, and that is when it was paid.
    await runtime.db.prepare("INSERT INTO payment_entitlement_events(id,entitlement_id,created_at) VALUES('evt_paid',?,'2026-03-11T09:00:00.000Z')").bind(id("paid")).run();

    const revenue = async query => Object.fromEntries((await runtime.data(`/api/app/reports/scheduling?${new URLSearchParams(query)}`)).tiles.find(tile => tile.key === "revenue").figures.map(figure => [figure.key, figure.value]));
    assert.deepEqual(await revenue({ fromDate: "2026-03-01", throughDate: "2026-03-31" }), { revenue: 0, credit_sales: 90_000, fees: 0, refunds: 0, net: 90_000 });
    assert.equal((await revenue({ fromDate: "2026-03-11", throughDate: "2026-03-11", eventTypeId: eventId })).credit_sales, 85_000);
    assert.deepEqual(await revenue({ fromDate: "2026-04-01", throughDate: "2026-04-30" }), { revenue: 0, fees: 0, refunds: 0, net: 0 });

    const { rows, creditSales } = await runtime.data("/api/app/payments/reconciliation");
    assert.deepEqual([rows.length, creditSales.map(sale => [sale.name, sale.email, sale.amountCents, sale.paidAt])], [0, [["ten", "paid@example.test", 85_000, "2026-03-11T09:00:00.000Z"], ["card", "gave@example.test", 5_000, bought]]]);
    const csv = (await (await runtime.api("/api/app/payments/export.csv")).text()).split("\r\n");
    assert.deepEqual(csv.slice(1), ['"","ten","paid@example.test","package_sale","85000","usd","cs_paid","succeeded","no"', '"","card","gave@example.test","gift_sale","5000","usd","cs_gave","succeeded","no"']);
  } finally { await runtime.close(); }
});

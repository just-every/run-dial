import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { contract } from './contract.mjs';
import { fixture, sqliteBinding, testPlatform } from './archive/fixture.mjs';
import { createArchive, restoreArchive } from './archive/artifact.mjs';
import { schemaModel } from '../scripts/archive/schema.mjs';
import { creditTables } from '../scripts/archive/policy.mjs';

async function credits(db) {
  const { outputFiles } = await build({ stdin: { contents: "export { Entitlements } from './src/core/features/payments/entitlements.ts'; export { issueCoupon } from './src/core/features/payments/coupons.ts';", resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'esm', external: ['cloudflare:workers'] });
  const { Entitlements, issueCoupon } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
  const runtime = { SESSION_SECRET: 'synthetic-test-owner-held-salt' }, clock = async () => new Date('2026-10-08T15:00:00.000Z'), binding = sqliteBinding(db);
  const ledger = new Entitlements(binding, runtime, async () => ({ refusal: 'not_connected' }), clock);
  /** The code Dial mails to the address on record, taken out of the outbox as the client reads it. */
  const mailed = async email => {
    await ledger.mailCode({ id: 'event_types-1', title: 'Coaching' }, email, 'Synthetic host');
    const { payload_json: mail } = db.prepare("DELETE FROM delivery_outbox WHERE idempotency_key LIKE 'credit-code:%' RETURNING payload_json").get();
    assert.equal(JSON.parse(mail).to, email);
    return JSON.parse(mail).text.split('Code: ')[1];
  };
  return { ledger, mailed, issue: input => issueCoupon(binding, runtime, clock, 'event_types-1', input, 'usd') };
}
const coupon = { name: 'Two visits left from before', email: 'rowan@example.test', amountCents: 9500, sessions: 2, validityDays: 90, idempotencyKey: '00000000-0000-4000-8000-000000000001' };

contract('PAY-004', 'a backup carries every package, coupon and used visit, and a restored credit books by its email address', async () => {
  const source = await fixture(), target = await schemaModel();
  try {
    const issued = await (await credits(source.db)).issue(coupon);
    assert.equal(issued.kind, 'issued');
    const archive = await createArchive(testPlatform(source.db));
    assert.ok(!JSON.stringify(archive).includes(issued.code), 'the redemption code never travels');
    const destination = testPlatform(target.db);
    await restoreArchive(destination, archive);
    for (const table of ['payment_products', 'payment_redemptions']) assert.deepEqual(target.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(), source.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(), table);
    const { ledger, issue, mailed } = await credits(target.db);
    const bought = await ledger.resolve('event_types-1', 'invitee@example.test', await mailed('invitee@example.test'), { priceCents: 5000, currency: 'usd' });
    assert.equal(bought.kind, 'available'); assert.equal(bought.entitlement.balance, 2, 'the visits left are the visits left');
    const carried = await ledger.resolve('event_types-1', coupon.email, await mailed(coupon.email), { priceCents: 9500, currency: 'usd' });
    assert.equal(carried.kind, 'available'); assert.equal(carried.dueNowCents, 0); assert.equal(carried.entitlement.balance, 2);
    assert.deepEqual((await ledger.resolve('event_types-1', coupon.email, issued.code, { priceCents: 9500, currency: 'usd' })).reason, 'credit_not_found', 'an old code opens nothing after a restore');
    await issue(coupon);
    assert.equal(target.db.prepare('SELECT count(*) AS n FROM payment_entitlements WHERE is_coupon=1').get().n, 1, 'repeating the old issue command creates no second credit');
    assert.deepEqual(await createArchive(destination), archive, 'the restored install backs up to the same content');
  } finally { source.db.close(); target.db.close(); }
});

contract('DATA-001', 'a backup made before credits could travel still restores, and invents no credit', async () => {
  const source = await fixture(), target = await schemaModel(), used = await schemaModel();
  try {
    for (const table of [...creditTables].reverse()) source.db.exec(`DELETE FROM ${table}`);
    const earlier = await createArchive(testPlatform(source.db), undefined, { leftOut: creditTables });
    assert.ok(!earlier.tables.some(table => creditTables.includes(table.name)));
    await restoreArchive(testPlatform(target.db), earlier);
    assert.deepEqual(target.db.prepare('SELECT id,invitee_email FROM bookings ORDER BY id').all(), source.db.prepare('SELECT id,invitee_email FROM bookings ORDER BY id').all());
    for (const table of creditTables) assert.equal(target.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, table);
    used.db.exec("INSERT INTO payment_products(id,event_type_id,kind,name,sessions,amount_cents,validity_days,created_at,updated_at) VALUES('present','event_types-1','package','Ten visits',10,85000,365,'2026-10-07T00:00:00.000Z','2026-10-07T00:00:00.000Z')");
    await assert.rejects(restoreArchive(testPlatform(used.db), earlier), /destination|not.empty/);
  } finally { source.db.close(); target.db.close(); used.db.close(); }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { custodyFixture, privateNote, subject } from './custody-fixture.mjs';
import { restoredApprovalFixture } from './legacy-approval-fixture.mjs';
import { heldPolicy } from '../../modules/agent-door/conformance/crypto.mjs';
import { redactedAudit } from '../../modules/agent-door/conformance/erasure.mjs';

const released = process.env.DIAL_RELEASED_CHECKOUT;
const target = resolve(process.env.DIAL_CUSTODY_CHECKOUT ?? '.');
const reviewKey = 'com.runeditrun/review', approvalKey = 'com.runeditrun/approval';
const metadata = (answer, key) => answer.result?._meta?.[key];
const assertPrivate = text => {
  assert.equal(text.includes(subject), false, 'erased email must not appear');
  assert.equal(text.includes(privateNote), false, 'erased note must not appear');
};

test('a synchronized Business relay receives both redactions after native person erasure', async t => {
  const fixture = await custodyFixture(target);
  t.after(fixture.close);
  const { context, db, makeBooking, erase, pull, accessToken } = fixture;
  await makeBooking();
  const reviewed = await context.tool('dial.clients.add_note', { email: subject, body: privateNote, idempotency_key: randomUUID() });
  const pending = await context.tool('dial.clients.history', { email: subject });
  const review = metadata(reviewed, reviewKey), approval = metadata(pending, approvalKey);
  assert.ok(review?.id && approval?.id);
  const ids = [reviewed.decision.id, pending.decision.id];
  const before = (await context.personJson('/agents/api/audit')).rows.filter(row => ids.includes(row.id));
  assert.equal(before.length, 2);
  const synced = await pull(0);
  assert.equal(synced.status, 200);
  assert.equal(synced.body.cursor, synced.body.head);
  assert.deepEqual(synced.body.decisions.filter(row => ids.includes(row.id)).map(row => row.review?.state ?? row.approval?.state), ['open', 'pending']);
  const policy = (await context.personJson('/agents/api/state')).policy;
  const authorization = () => db.prepare('SELECT envelope,local_document,local_paused FROM agent_door_state WHERE id=1').first();
  const beforePolicy = JSON.stringify(await authorization());
  await erase();
  const incremental = await pull(synced.body.cursor);
  assert.equal(incremental.status, 200);
  assert.deepEqual(incremental.body.decisions.map(row => row.id).sort(), [...ids].sort(), 'the saved cursor must receive both retired decisions');
  for (const row of incremental.body.decisions) {
    assert.ok(row.seq > synced.body.cursor);
    assert.deepEqual(Object.keys(row).sort(), ['agent', 'at', 'classes', 'disposition', 'erased', 'id', 'seq', 'tool']);
    assert.equal(row.erased, true);
  }
  assert.equal(incremental.body.more, false);
  assert.deepEqual((await pull(incremental.body.cursor)).body.decisions, []);
  assert.equal((await pull(0, { business: randomUUID() })).status, 404);
  assertPrivate(JSON.stringify(incremental.body));
  const audit = (await context.personJson('/agents/api/audit')).rows.filter(row => ids.includes(row.id));
  assert.deepEqual(audit.map(row => row.id), before.map(row => row.id));
  for (const row of audit) assert.ok(row.tombstone && redactedAudit(row, before.find(original => original.id === row.id)));
  assertPrivate(JSON.stringify(audit));
  const retiredReview = (await context.personJson('/agents/api/reviews')).reviews.find(row => row.id === review.id);
  assert.ok(retiredReview.tombstone);
  assert.equal((await context.personJson(`/agents/api/approvals/${approval.id}`)).approval.code, 'subject_erased');
  const summary = await context.personRequest(`/agents/api/approvals/${approval.id}/approve`, { method: 'POST', body: '{}' });
  assert.equal(summary.status, 409);
  const preview = await fixture.data('/api/app/privacy/preview', { email: subject });
  assert.equal(preview.bookings, 0);
  assert.deepEqual((await context.personJson('/agents/api/state')).policy, policy);
  assert.equal(JSON.stringify(await authorization()) === beforePolicy, true, 'native erasure preserves the adopted authorization configuration');
  const noScope = await context.tool('dial.clients.history', { email: subject }, { token: await accessToken('events:read') });
  assert.equal(noScope.status, 403);
});

test('v0.5.5 erased approval survives the upgrade through all three native views', async t => {
  assert.ok(released, 'Set DIAL_RELEASED_CHECKOUT to the built v0.5.5 checkout');
  const source = await custodyFixture(resolve(released));
  let old, audit;
  try {
    await source.makeBooking();
    const pending = await source.context.tool('dial.clients.history', { email: subject });
    const handle = metadata(pending, approvalKey);
    assert.ok(handle?.id);
    await source.erase();
    old = await source.db.prepare('SELECT * FROM agent_door_approvals WHERE id=?').bind(handle.id).first();
    audit = await source.db.prepare('SELECT * FROM agent_door_audit WHERE id=?').bind(pending.decision.id).first();
    const saved = JSON.parse(old.saved);
    assert.equal(old.state, 'expired');
    assert.equal(old.result, null);
    assert.equal(Object.hasOwn(saved, 'result'), false);
    assert.equal(Object.hasOwn(saved, 'tombstone'), false);
  } finally { await source.close(); }
  const fixture = await restoredApprovalFixture(target, old, audit);
  t.after(fixture.close);
  const { control, personRequest } = fixture;
  assert.ok(control?.id);
  const paths = [`/agents/approvals/${old.id}`, `/agents/api/approvals/${old.id}`, '/agents/api/approvals', '/agents'];
  const responses = await Promise.all(paths.map(path => personRequest(path).catch(error => {
    if (!(error instanceof TypeError) || !error.message.includes("reading 'decision'")) throw error;
    return new Response(null, { status: 500 });
  })));
  assert.deepEqual(responses.map(response => response.status), [200, 200, 200, 200]);
  const [html, detail, list, dashboard] = await Promise.all(responses.map(response => response.text()));
  for (const payload of [html, detail, list, dashboard]) assertPrivate(payload);
  assert.match(html, /Record erased/);
  assert.doesNotMatch(html, /data-approval-action/);
  const erased = JSON.parse(detail).approval;
  assert.deepEqual([erased.state, erased.code, erased.summary, erased.approvers, erased.approvals, erased.decision_id], ['expired', 'subject_erased', {}, [], [], '']);
  const approvals = JSON.parse(list).approvals;
  assert.deepEqual(approvals.find(row => row.id === old.id), erased);
  assert.equal(approvals.find(row => row.id === control.id).state, 'pending');
  assert.ok(dashboard.includes(control.id));
  assert.ok(dashboard.includes(`/agents/approvals/${old.id}`));
  assert.match(dashboard, /Approval closed because the record was erased/);
  assert.match(await (await personRequest(`/agents/approvals/${control.id}`)).text(), /data-approval-action="approve"/);
  assert.equal((await personRequest(`/agents/api/approvals/${old.id}/approve`, {})).status, 409);
  assert.equal((await fixture.fetch(`/agents/api/approvals/${old.id}`)).status, 401);
});

test('the 201st open review is reachable from the normal signed-in dashboard', async t => {
  const { context, fetch, accessToken, adopt, close } = await custodyFixture(target);
  t.after(close);
  const open = metadata(await context.tool('dial.profile.get', {}), reviewKey);
  assert.ok(open?.id);
  await adopt({ ...heldPolicy(), reviewers: ['role:editor'] });
  const hidden = metadata(await context.tool('dial.profile.get', {}), reviewKey);
  assert.ok(hidden?.id);
  await adopt();
  for (let index = 0; index < 200; index++) assert.ok(metadata(await context.tool('dial.profile.get', {}), reviewKey)?.id);
  const first = await (await context.personRequest('/agents')).text();
  assert.equal([...first.matchAll(/data-review-id=/g)].length, 200);
  assert.ok(!first.includes(open.id));
  const older = first.match(/href="(\/agents\?after=\d+#reviews-title)">Older reviews/);
  assert.ok(older, 'the normal review view must link to its older page');
  const nextPath = older[1].split('#')[0];
  const later = await (await context.personRequest(nextPath)).text();
  assert.equal([...later.matchAll(/data-review-id=/g)].length, 1);
  assert.ok(later.includes(open.id));
  assert.ok(!later.includes(hidden.id));
  assert.match(later, /href="\/agents#reviews-title">Newest reviews/);
  const token = await accessToken('dial:read');
  for (const page of ['/agents', nextPath]) {
    assert.doesNotMatch(await (await fetch(page)).text(), /data-review-id=/);
    assert.doesNotMatch(await (await fetch(page, { headers: { Authorization: `Bearer ${token}` } })).text(), /data-review-id=/);
  }
  const api = await context.personRequest('/agents/api/reviews');
  assert.equal((await api.json()).reviews.length, 200);
  const apiNext = nextPath.replace('/agents?', '/agents/api/reviews?');
  assert.equal(api.headers.get('link'), `<${apiNext}>; rel="next"`);
  assert.equal((await fetch(apiNext)).status, 401);
  assert.deepEqual((await context.personJson(apiNext)).reviews.map(row => row.id), [open.id]);
});

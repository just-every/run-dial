import assert from 'node:assert/strict';
import test from 'node:test';
import { contract } from './contract.mjs';
import { documentationJourney } from './agent-door/core-journey.mjs';
import { buildDocumentationWorker } from './agent-door/documentation-journey.mjs';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { emittedFixture, fixture, origin } from './mail-connection/fixture.mjs';
import { linkMessage } from '../modules/operator-auth/identity/email-link/message.mjs';
import { senderHealthJourney } from './mail-connection/health-journey.mjs';
import { bookingRelayJourney, bookingStatusScreens } from './mail-connection/booking-journey.mjs';
import { editorReadinessJourney } from './mail-connection/editor-readiness-journey.mjs';

const browserOptions = { headless: true, args: ['--use-mock-keychain', '--password-store=basic'] };
let browserSkip;
if (!process.env.CI) {
  try {
    const browser = await chromium.launch(browserOptions);
    await browser.close();
  } catch (error) {
    if (!error.message.startsWith("browserType.launch: Executable doesn't exist at ")) throw error;
    browserSkip = 'Playwright Chromium is not installed. Run pnpm exec playwright install chromium.';
  }
}

test('NOTIFY-005: the emitted Worker sends Managed sign-in mail, refuses redirects, queues throttled mail and shows a retired credential to its owner', async t => {
  if (browserSkip) return t.skip(browserSkip);
  let browser, context;
  // After hooks run in registration order. Drain browser requests while their
  // Worker is still alive, then close the browser before the fixture disposes it.
  t.after(async () => {
    try { await context?.unrouteAll({ behavior: 'wait' }); }
    finally { await browser?.close(); }
  });
  const calls = [], relay = 'https://platform.example.test/api/managed-mail/send';
  let status = 202, retryAfter = '180';
  const managedConfig = { MAIL_PROVIDER: 'rer', MAIL_API_KEY: 'synthetic-managed-credential', MAIL_RELAY_URL: relay };
  const outbound = async request => {
    assert.equal(request.url, relay);
    assert.equal(request.method, 'POST');
    // A network receiver cannot see fetch options. Native acceptance plus the
    // redirect destination never being requested proves manual mode in workerd.
    assert.equal(request.headers.get('authorization'), 'Bearer synthetic-managed-credential');
    assert.equal(request.headers.get('content-type'), 'application/json');
    const body = await request.json();
    calls.push(body);
    if (status === 307) return new Response(null, { status, headers: { Location: 'https://credential-thief.example.test/' } });
    assert.ok(body.to, 'only a real message ever reaches the relay');
    // The relay's labels: a link the person asked for is auth, the confirmation of their own booking is
    // transactional, and reminders, notices to hosts and what a host set off carry none.
    const kind = body.text.includes('/auth/confirm') ? 'auth'
      : body.to === 'invitee@example.test' && body.subject.startsWith('Confirmed: ') ? 'transactional' : undefined;
    assert.deepEqual(Object.keys(body).sort(), ['html', ...(kind ? ['kind'] : []), 'subject', 'text', 'to'], body.subject);
    assert.equal(body.kind, kind, body.subject);
    assert.ok(['invitee@example.test', 'owner@example.test'].includes(body.to));
    return Response.json(status === 202 ? { accepted: true } : { error: 'sensitive provider body must not reach Dial' }, { status, headers: status === 429 ? { 'Retry-After': retryAfter } : {} });
  };
  const f = await emittedFixture(t, managedConfig, outbound);
  assert.equal((await f.request('/api/app/mail/check', {})).status, 200);
  assert.equal((await f.fetch('/api/app/profile', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Robin Miller', handle: 'robin', title: 'Independent consultant', biography: 'Practical conversations about your next project.', timezone: 'Australia/Brisbane', focusAreas: [], socialProof: [] }) })).status, 200);
  const created = await f.request('/api/app/event-types', { title: 'Project conversation', slug: 'project-conversation', description: 'Talk through your next project with Robin.', durationMinutes: 30, color: '#f08c52', locationType: 'phone', locationLabel: 'Phone call', locationValue: '+61755550123', listed: true, alternativeRequestsEnabled: true, slotIncrementMinutes: 15, minimumNoticeMinutes: 240, bookingHorizonDays: 60, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, availability: [{ weekday: 1, startMinute: 540, endMinute: 1020 }] });
  assert.equal(created.status, 201);
  const event = await created.json();
  assert.equal((await f.request(`/api/app/event-types/${event.id}/publish`, {})).status, 200);
  const now = new Date(), at = now.toISOString();
  // A real queued invitee notice, with network as the only substituted edge.
  const enqueue = async (id, recipient = {}) => {
    await f.db.prepare("INSERT INTO delivery_outbox(id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at) VALUES(?,'mail_send',?,?,'pending',0,?,?,?)")
      .bind(id, id, JSON.stringify({ to: 'invitee@example.test', subject: 'A conversation with Robin', text: 'Your conversation is confirmed.', html: '<p>Your conversation is confirmed.</p>', ...recipient }), at, at, at).run();
  };
  const row = id => f.db.prepare('SELECT state,attempts,last_error_code,next_attempt_at FROM delivery_outbox WHERE id=?').bind(id).first();
  const processDelivery = async id => { await f.queue(id); return (await row(id)).state; };
  await enqueue('managed-accepted');
  assert.equal(await processDelivery('managed-accepted'), 'succeeded');
  assert.equal(await processDelivery('managed-accepted'), 'succeeded');
  assert.equal((await row('managed-accepted')).attempts, 1);
  assert.equal(calls.filter(body => body.to).length, 1, 'a completed command is never sent twice');
  status = 429;
  await enqueue('managed-throttled');
  const throttledAt = Date.now();
  assert.equal(await processDelivery('managed-throttled'), 'pending');
  const due = Date.parse((await row('managed-throttled')).next_attempt_at);
  assert.ok(due >= throttledAt + 180_000 && due <= Date.now() + 180_000);
  const afterThrottle = calls.length;
  assert.equal(await processDelivery('managed-throttled'), 'pending');
  assert.equal(calls.length, afterThrottle, 'an early queue redelivery does not submit again');
  status = 202;
  await f.db.prepare('UPDATE delivery_outbox SET next_attempt_at=? WHERE id=?').bind(at, 'managed-throttled').run();
  assert.equal(await processDelivery('managed-throttled'), 'succeeded');
  assert.equal((await row('managed-throttled')).attempts, 2);
  status = 429;
  const owner = await f.db.prepare('SELECT id,access_generation AS generation FROM operators WHERE normalized_email=?').bind('owner@example.test').first();
  await enqueue('managed-operator-throttled', { to: 'owner@example.test', recipientRole: 'operator', operatorAccess: owner });
  const operatorAt = Date.now();
  assert.equal(await processDelivery('managed-operator-throttled'), 'pending');
  assert.ok(Date.parse((await row('managed-operator-throttled')).next_attempt_at) >= operatorAt + 180_000, 'Retry-After survives the native notification coordinator');
  retryAfter = '86400';
  const bounded = await fixture(t, managedConfig, outbound);
  await bounded.db.prepare("INSERT INTO delivery_outbox(id,kind,idempotency_key,payload_json,state,attempts,next_attempt_at,created_at,updated_at) VALUES('bounded','mail_send','bounded',?,'pending',0,?,?,?)")
    .bind(JSON.stringify({ to: 'invitee@example.test', subject: 'Retry window', text: 'Your conversation is confirmed.', html: '<p>Your conversation is confirmed.</p>' }), at, at, at).run();
  let retryAt = at;
  const deadline = Date.parse(at) + 60 * 60_000;
  for (let attempt = 1; attempt <= 6; attempt++) {
    const result = await (await bounded.request('/__fixture/process', { outboxId: 'bounded', now: retryAt })).json();
    const record = await bounded.db.prepare("SELECT state,attempts,last_error_code,next_attempt_at FROM delivery_outbox WHERE id='bounded'").first();
    assert.equal(record.attempts, attempt);
    assert.equal(record.last_error_code, 'quota_exhausted');
    assert.equal(result.result, attempt < 6 ? 'retrying' : 'failed');
    assert.equal(record.state, attempt < 6 ? 'pending' : 'failed');
    if (attempt < 6) {
      assert.ok(Date.parse(record.next_attempt_at) <= deadline, `NOTIFY-005: attempt ${attempt} due ${record.next_attempt_at}, first ${at}, current ${retryAt}`);
      assert.ok(Date.parse(record.next_attempt_at) >= Date.parse(retryAt));
      if (attempt === 1) {
        const sent = calls.length;
        assert.equal((await (await bounded.request('/__fixture/process', { outboxId: 'bounded', now: at })).json()).result, 'not_due');
        assert.equal(calls.length, sent);
      }
      retryAt = record.next_attempt_at;
    }
  }
  const sent = calls.length;
  assert.equal((await (await bounded.request('/__fixture/process', { outboxId: 'bounded', now: retryAt })).json()).result, 'not_due');
  assert.equal(calls.length, sent, 'a final failed command is not sent again');
  await bounded.close();
  retryAfter = '180';
  status = 401;
  await enqueue('managed-retired');
  assert.equal(await processDelivery('managed-retired'), 'failed');
  assert.equal((await row('managed-retired')).last_error_code, 'unauthorized');
  const health = await (await f.request('/api/app/mail/connection')).json();
  assert.equal(health.state, 'unhealthy');
  assert.equal(health.reason, 'unauthorized');
  assert.equal((await f.request('/api/app/mail/check', {})).status, 503);
  assert.equal((await f.request(`/api/app/event-types/${event.id}/publish`, {})).status, 409);
  t.diagnostic('401: permanent failure, unhealthy sender, publication blocked; provider response body stays private');
  status = 307;
  await enqueue('managed-redirect');
  assert.equal(await processDelivery('managed-redirect'), 'failed');
  assert.equal((await row('managed-redirect')).last_error_code, 'permanent_delivery_failure');
  assert.equal((await f.db.prepare('SELECT state FROM base_mail_dispatch WHERE delivery_id=?').bind('managed-redirect').first()).state, 'rejected');
  t.diagnostic('307: rejected, no redirect destination requested; fetch redirect=manual');
  status = 202;
  assert.equal((await f.request('/auth/magic-link', { email: 'owner@example.test', returnTo: '/app' })).status, 202);
  const signIn = calls.find(body => body.to === 'owner@example.test' && body.text.includes('/auth/confirm'));
  assert.ok(signIn, 'native authentication sends automated mail through the relay');
  const confirmation = new URL(signIn.text.split('\n\n').at(-1));
  assert.equal(confirmation.origin, origin);
  assert.equal(confirmation.pathname, '/auth/confirm');
  assert.deepEqual(signIn, { to: 'owner@example.test', kind: 'auth', ...linkMessage({ branding: { productName: 'Dial', accentColor: '#1d1c1a' }, linkSeconds: 900 }, { kind: 'signin' }, confirmation.href) });
  t.diagnostic('sign-in: exact POST URL, bearer authorization, JSON recipient/subject/text/html/kind; Auto-Submitted is relay-owned');
  t.diagnostic('429: Retry-After=180 persisted for invitee and owner; early delivery skipped; due retry accepted once');
  const missing = await fixture(t, { MAIL_PROVIDER: 'rer', MAIL_API_KEY: undefined, MAIL_RELAY_URL: relay });
  assert.equal((await missing.request('/api/app/mail/check', {})).status, 503);
  assert.equal(missing.calls, 0);
  await missing.close();

  browser = await chromium.launch(browserOptions);
  context = await browser.newContext();
  let browserIp;
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    assert.equal(url.origin, origin);
    const response = await f.fetch(url.pathname + url.search, { method: request.method(), headers: { ...request.headers(), cookie: request.headers().cookie ?? '', 'cf-connecting-ip': browserIp }, body: request.postDataBuffer() ?? undefined });
    const headers = Object.fromEntries(response.headers);
    for (const name of ['content-encoding', 'content-length', 'transfer-encoding']) delete headers[name];
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); t.diagnostic(error.message); });
  const screenshot = async name => {
    const directory = process.env.DIAL_MAIL_SHOTS ?? process.env.DIAL_LOGIN_HINT_SHOTS;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    await page.screenshot({ path: join(directory, name), fullPage: true });
  };
  const spec = JSON.parse(await readFile(new URL('../management/integration/deployment-spec.json', import.meta.url)));
  const signInSurface = spec.surfaces.app.signIn;
  const ownerEntry = new URL(signInSurface.path, origin);
  if (signInSurface.loginHint) ownerEntry.searchParams.set('login_hint', 'owner@example.test');
  for (const width of [1440, 390]) {
    // Desktop and phone are separate connecting clients with their real budgets.
    browserIp = width === 1440 ? '198.18.0.3' : '198.18.0.4';
    await context.clearCookies(); // Each sign-in form starts with an anonymous browser.
    await page.setViewportSize({ width, height: 900 });
    const before = calls.length;
    assert.equal((await page.goto(ownerEntry.href)).status(), 200);
    await page.locator('[data-signin-ready]').waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Email address' }).inputValue(), 'owner@example.test');
    assert.equal(calls.length, before, 'a hint never submits the form');
    assert.ok(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
    await screenshot(`login-hint-${width}.png`);
    await page.goto(origin + '/signin');
    assert.equal(await page.getByRole('textbox', { name: 'Email address' }).inputValue(), '');
    await page.goto(origin + '/signin?login_hint=invalid%3Cscript%3E');
    assert.equal(await page.getByRole('textbox', { name: 'Email address' }).inputValue(), '');
    assert.equal((await page.goto(ownerEntry.href)).status(), 200);
    await page.locator('[data-signin-ready]').waitFor();
    await page.getByRole('button', { name: 'Send magic link' }).click();
    await page.getByRole('status').waitFor();
    assert.ok(calls.length > before, 'the owner explicitly submits sign-in');
    await screenshot(`login-hint-sent-${width}.png`);
    // Consume the email link through native authentication before private Settings.
    const mailedLink = new URL(calls.findLast(body => body.to === 'owner@example.test' && body.text.includes('/auth/confirm')).text.split('\n\n').at(-1));
    const signedIn = await f.fetch('/auth/confirm', { method: 'POST', headers: { cookie: '', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: mailedLink.searchParams.get('token') }) });
    assert.equal(signedIn.status, 303);
    const session = signedIn.headers.get('set-cookie').split(';')[0];
    await context.addCookies([{ name: session.slice(0, session.indexOf('=')), value: session.slice(session.indexOf('=') + 1), url: origin, secure: true, httpOnly: true, sameSite: 'Lax' }]);
    status = 401;
    await page.goto(origin + '/setup/settings');
    await page.getByRole('button', { name: 'Check sender' }).click();
    await page.getByRole('button', { name: 'Check sender', exact: true }).waitFor();
    await page.getByText(/Mail credentials were refused/).waitFor();
    assert.ok(!(await page.locator('body').innerText()).includes('sensitive provider body'));
    await screenshot(`managed-mail-credential-${width}.png`);
    status = 202;
  }
  // A real accepted send is what clears a refusal the relay gave; the check itself never calls the relay.
  for (const [refusal, reason] of [[403, 'forbidden'], [503, 'provider_unavailable']]) {
    status = refusal;
    await enqueue(`managed-${reason}`);
    await processDelivery(`managed-${reason}`);
    const recorded = await (await f.request('/api/app/mail/connection')).json();
    assert.equal(recorded.state, 'unhealthy'); assert.equal(recorded.reason, reason);
  }
  status = 202;
  const beforeCron = calls.length;
  for (let minute = 0; minute < 3; minute++) await f.scheduled();
  assert.equal(calls.length, beforeCron, 'three minutes of the scheduled pass send nothing to the relay');
  assert.equal((await f.request('/api/app/mail/check', {})).status, 503, 'a recorded refusal stands until a real send is accepted');
  await enqueue('managed-recovered');
  assert.equal(await processDelivery('managed-recovered'), 'succeeded');
  assert.equal((await f.request('/api/app/mail/check', {})).status, 200);
  assert.equal(calls.length, beforeCron + 1, 'the check sent nothing; the one real send did');
  await bookingRelayJourney(f, event, calls);
  t.diagnostic('real booking: relay 202 with a null receipt is durably accepted; both cancellation notices succeed; invitee calendar file is available through the mail’s private download link');
  const bookingUrl = origin + '/book/robin/project-conversation';
  assert.equal((await f.fetch(`/api/app/event-types/${event.id}/copy-report`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Dial-Copy-Report': '1' }, body: JSON.stringify({ url: bookingUrl }) })).status, 200);
  assert.equal((await f.request('/api/app/host-setup/complete', {})).status, 200);
  await senderHealthJourney(page, origin, screenshot, width => { browserIp = width === 1440 ? '198.18.0.5' : '198.18.0.6'; });
  await bookingStatusScreens(page, origin, screenshot, width => { browserIp = width === 1440 ? '198.18.0.7' : '198.18.0.8'; });
  await editorReadinessJourney({ page, origin, f, event, calls, screenshot, selectClient: width => { browserIp = width === 1440 ? '198.18.0.9' : '198.18.0.10'; } });
  assert.deepEqual(errors, []);
  t.diagnostic('1440/390: login_hint survives SSR and hydration, bare/invalid hints stay empty, explicit submission succeeds, owner sees credential recovery');
});

// Both emitted-Worker journeys own a build. Keep their registrations in this
// file so Node runs them sequentially, including each journey's cleanup.
contract('BASE-AGENT-013', 'production agent documentation matches the current MCP inventory without effects', async t => {
  // The documentation journey also supports system Chromium.
  if (browserSkip && !existsSync('/usr/bin/chromium')) return t.skip(browserSkip);
  await buildDocumentationWorker();
  await documentationJourney();
});

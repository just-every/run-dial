import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { bootstrapTestOwner, confirmAuthLink, localMagicLink } from './auth-client.mjs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contract } from './contract.mjs';
import { startWebhookRuntime } from './booking-wire/webhook-runtime.mjs';
import { bookingMail, htmlBody, recipient, textBody, wireMail } from './booking-wire/mail-contracts.mjs';

contract(['FLOW-004', 'BOOK-011'], 'an opted-in no-show sends one rebooking email through native attendance and delivery', async context => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const state = await mkdtemp(join(tmpdir(), 'dial-no-show-'));
  const runtime = await startWebhookRuntime({ state, port, origin });
  context.after(async () => { await runtime.dispose(); await rm(state, { recursive: true, force: true }); });
  let cookie;
  const call = (path, body, { anonymous = false, method = body === undefined ? 'GET' : 'POST' } = {}) => fetch(origin + path, {
    method, redirect: 'manual', headers: {
      origin, 'content-type': 'application/json', ...(!anonymous && cookie ? { cookie } : {}),
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = async (path, body, expected = 200, options) => {
    const response = await call(path, body, options);
    assert.equal(response.status, expected, path.split('?')[0]);
    return response.json();
  };
  await json('/wire/init', {});
  const bootstrap = await bootstrapTestOwner(origin);
  assert.equal(bootstrap.status, 303);
  cookie = bootstrap.headers.get('set-cookie').split(';')[0];
  const { eventId } = await json('/__fixtures/setup', {});
  await json('/wire/control', { name: 'google-conference', value: 'success' });

  const source = await json(`/api/app/event-types/${eventId}`);
  const duplicate = () => json(`/api/app/event-types/${eventId}/duplicate`, {}, 201);
  const disabledEvent = await duplicate();
  const disabled = await json(`/api/app/event-types/${disabledEvent.id}/publish`, {});
  const settings = id => `/api/app/event-types/${id}/no-show-rebooking`;
  const set = (id, enabled, expected = 200, anonymous = false) => json(settings(id), { enabled }, expected, { method: 'PUT', anonymous });
  assert.deepEqual(await json(settings(eventId)), { enabled: false });
  await set(eventId, true, 401, true);
  await set(eventId, 'true', 400);
  assert.deepEqual(await json(settings(eventId)), { enabled: false });
  assert.deepEqual(await set(eventId, true), { enabled: true });
  assert.deepEqual(await json(settings((await duplicate()).id)), { enabled: true }, 'draft duplication preserves the rule');
  assert.deepEqual(await set(disabled.id, true), { enabled: true });
  assert.deepEqual(await set(disabled.id, false), { enabled: false }, 'another event has its own setting');

  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const publicJson = (path, body, status) => json(path, body, status, { anonymous: true });
  async function book(path, event, email) {
    const offers = await publicJson(`/api/public${path}/availability?week=${week}&inviteeTimezone=UTC`);
    assert.ok(offers.slots.length, 'the booking link offers times');
    const startAt = offers.slots[0].startAt;
    const { nonce } = await publicJson(`/api/public${path}/selection`, { startAt, inviteeTimezone: 'UTC' }, 201);
    return publicJson(`/api/public${path}/confirm`, {
      nonce, startAt, inviteeTimezone: 'UTC', name: 'Dial rebooking guest', email,
      answers: Object.fromEntries(event.questions.map(question => [question.key, 'Synthetic private answer'])),
    }, 201);
  }
  const pathFor = event => `/book/dial-host/${event.slug}`;
  const email = name => `dial-no-show-${name}@example.test`;
  const missed = await book(pathFor(source), source, email('missed'));
  const attended = await book(pathFor(source), source, email('attended'));
  const optedOut = await book(pathFor(disabled), disabled, email('disabled'));
  const corrected = await book(pathFor(source), source, email('corrected'));
  const revoked = await book(pathFor(disabled), disabled, email('revoked'));
  const deliver = id => json('/__fixtures/deliver', id ? { id } : {});
  await deliver();
  await deliver();
  const snapshot = () => json('/wire/state');
  const subject = 'Choose a new time for your booking';
  const rebookingMail = state => wireMail(state).filter(mail => mail.subject === subject);
  assert.deepEqual(rebookingMail(await snapshot()), [], 'booking creation sends no rebooking email');

  const mark = (booking, status, expected = 200) => json(`/api/app/bookings/${booking.bookingReference}/attendance`,
    { status, note: 'Synthetic private attendance note' }, expected);
  assert.equal((await mark(missed, 'no_show', 409)).error.code, 'booking_not_ended');
  for (const booking of [missed, attended, optedOut, corrected, revoked]) {
    const ended = await call('/__fixtures/booking-ended', { id: booking.bookingReference });
    assert.equal(ended.status, 204);
  }
  const marked = await Promise.all([mark(missed, 'no_show'), mark(missed, 'no_show')]);
  assert.equal(marked[0].attendance.status, 'no_show');
  assert.equal(marked[0].state, 'confirmed');
  await mark(attended, 'attended');
  await mark(optedOut, 'no_show');
  await set(disabled.id, true);
  await mark(optedOut, 'no_show');
  await mark(corrected, 'no_show');
  await mark(corrected, 'attended');
  await mark(revoked, 'no_show');
  await set(disabled.id, false);
  await set(disabled.id, true);

  const ownerCookie = cookie;
  const { operator: secondOwner } = await json('/api/app/operators', { email: 'second-dial-owner@example.test' }, 201);
  const { developmentLink } = await localMagicLink(origin);
  const secondSession = await confirmAuthLink(developmentLink);
  assert.equal(secondSession.status, 303);
  const secondCookie = secondSession.headers.get('set-cookie').split(';')[0];
  cookie = secondCookie;
  assert.equal((await json('/api/app/session')).operator.id, secondOwner.id);
  assert.deepEqual(await set(source.id, true), { enabled: true });
  cookie = ownerCookie;

  const commands = (await snapshot()).delivery_outbox.filter(row => JSON.parse(row.payload_json).messageKind === 'workflow');
  assert.deepEqual(commands.map(row => row.booking_id).sort(), [missed, corrected, revoked].map(booking => booking.bookingReference).sort());
  const command = commands.find(row => row.booking_id === missed.bookingReference);
  const correction = commands.find(row => row.booking_id === corrected.bookingReference);
  const withdrawn = commands.find(row => row.booking_id === revoked.bookingReference);
  await deliver(correction.id);
  await deliver(withdrawn.id);
  await json('/wire/control', { name: `mail-rate-limited:${email('missed')}`, value: 1 });
  await deliver(command.id);
  let captured = await snapshot();
  assert.equal(captured.delivery_outbox.find(row => row.id === command.id).state, 'pending',
    'saving the same setting as another owner preserves queued mail, and a definite 429 schedules a retry');
  assert.equal(captured.delivery_outbox.find(row => row.id === correction.id).state, 'failed', 'a corrected attendance mark withdraws the queued email');
  assert.equal(captured.delivery_outbox.find(row => row.id === withdrawn.id).last_error_code, 'workflow_authority_revoked',
    'turning the rule back on does not revive withdrawn mail');
  assert.equal(rebookingMail(captured).length, 1, 'only the refused attempt reached the mail edge');

  const due = await call('/__fixtures/due', { id: command.id });
  assert.equal(due.status, 204);
  await Promise.all([deliver(command.id), deliver(command.id)]);
  await mark(missed, 'no_show');
  await deliver(command.id);

  captured = await snapshot();
  const final = captured.delivery_outbox.find(row => row.id === command.id);
  assert.equal(final.state, 'succeeded');
  assert.equal(final.attempts, 2, 'only the refused and accepted attempts ran');
  const attempts = bookingMail(captured, missed.bookingReference).filter(mail => mail.subject === subject);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1], 'the retry retains the exact provider message and delivery key');
  assert.deepEqual(rebookingMail(captured), attempts, 'disabled, attended, corrected and revoked bookings never reach the mail provider');
  const sent = attempts[1];
  assert.deepEqual(recipient(sent), [email('missed')]);
  const link = new URL(textBody(sent).match(/Choose a new time: (https?:\/\/\S+)/u)[1]);
  assert.equal(link.href, origin + pathFor(source));
  assert.ok(htmlBody(sent).includes(`href="${link.href}"`));
  assert.doesNotMatch(textBody(sent), /private|\/manage\//iu);
  const replacement = await book(link.pathname, source, email('missed'));
  assert.notEqual(replacement.bookingReference, missed.bookingReference, 'the mailed link can confirm a fresh booking');

  await set(source.id, false);
  cookie = secondCookie;
  await set(source.id, true);
  const db = await runtime.getD1Database('DB');
  await db.prepare("UPDATE oa_operators SET status = 'inactive' WHERE email = ?").bind('second-dial-owner@example.test').run();
  cookie = ownerCookie;
  assert.deepEqual(await json(settings(source.id)), { enabled: false }, 'a rule without active owner authority reads as off');
  assert.deepEqual(await set(source.id, true), { enabled: true }, 'an active owner can reauthorize the rule');
});

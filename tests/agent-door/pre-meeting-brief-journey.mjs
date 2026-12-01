import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { serveHosted, HOSTED_ORIGIN } from '@runeditrun/rer/internal/cli/hosted-output.mjs';
import { accessToken, autonomousPolicy, seconds, signJws } from '../../modules/agent-door/conformance/crypto.mjs';
import { createProtocol, errorCode } from '../../modules/agent-door/conformance/protocol.mjs';
import { eventInput, profile } from './native-owner.mjs';

export async function preMeetingBriefJourney() {
  const surface = JSON.parse(await readFile('agent-surface.json', 'utf8'));
  const origin = HOSTED_ORIGIN, email = surface.verification.owner.email;
  const issuer = 'https://synthetic-dial-issuer.invalid', installationId = randomUUID(), kid = randomUUID();
  const business = 'synthetic-brief-business';
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKeys = JSON.stringify({ [kid]: { ...await webcrypto.subtle.exportKey('jwk', pair.publicKey), kid, alg: 'ES256', use: 'sig' } });
  const hosted = await serveHosted(process.cwd(), { fixturePreparation: true, bindings: {
    OWNER_EMAIL: email, SETUP_TOKEN: randomUUID(), RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: publicKeys, MAIL_PROVIDER: 'rer', MAIL_API_KEY: 'synthetic-brief-mail',
    MAIL_RELAY_URL: 'https://synthetic-brief-mail.invalid/send', MAIL_FROM: 'dial@example.test',
  }, outboundService: request => {
    assert.equal(request.url, 'https://synthetic-brief-mail.invalid/send');
    assert.equal(request.method, 'POST');
    return Response.json({ accepted: true }, { status: 202 });
  } });
  try {
    const preparation = await hosted.preparation();
    const request = (absolute, init = {}) => {
      const url = new URL(absolute);
      assert.equal(url.origin, origin);
      return hosted.fetch(url.href.slice(origin.length + 1), { ...init, headers: Object.fromEntries(new Headers(init.headers)) });
    };
    const signed = (type, claims) => {
      const iat = seconds();
      return signJws(pair.privateKey, kid, type, { v: 1, iss: issuer, aud: origin, email, jti: randomUUID(), iat, exp: iat + 300, ...claims });
    };
    const owner = await request(origin + '/auth/owner-claim', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: await signed('rer-owner-claim+jwt', { installationId }), displayName: profile.name, returnTo: '/app' }),
    });
    assert.equal(owner.status, 303);
    const cookie = owner.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
    await owner.body?.cancel();
    const db = await hosted.database('DB');
    const { operator_id: ownerId } = await db.prepare("SELECT operator_id FROM operator_setup_identity WHERE singleton_key='default'").first();
    const paired = await request(origin + '/api/rer/business-settings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: await signed('rer-business-settings+jwt', { sub: installationId, business, owner_id: ownerId, rev: 1, values: {}, logo: null, team: null }) }),
    });
    assert.equal(paired.status, 200);
    await paired.body?.cancel();

    const context = createProtocol({ fetch: request, origin, surface, signer: { issuer, installationId, kid, privateKey: pair.privateKey },
      person: { email, cookie, sub: ownerId }, business, consent: randomUUID(), agentId: 'synthetic-brief-agent', seq: 0, revision: 0, points: [] });
    await context.adopt(autonomousPolicy());
    const write = async (path, body, { method = 'POST', status = 200, headers } = {}) => {
      const response = await context.personRequest(path, { method, headers, body: JSON.stringify(body) });
      const raw = await response.text();
      assert.equal(response.status, status, `${method} ${path}: ${raw}`);
      return raw ? JSON.parse(raw) : undefined;
    };

    await write('/api/app/profile', profile, { method: 'PATCH' });
    await write('/api/app/mail/check', {});
    const question = (label, flags = {}) => ({ label, kind: 'text', required: false, options: [], ...flags });
    const event = await write('/api/app/event-types', { ...eventInput('brief-demo'),
      questions: [question('Agenda', { required: true }), question('Private reference', { private: true }), question('Optional background')] }, { status: 201 });
    const eventPath = `/api/app/event-types/${event.id}`;
    await write(eventPath + '/publish', {});
    await write(eventPath + '/copy-report', { url: `${origin}/book/${profile.handle}/${event.slug}` }, { headers: { 'X-Dial-Copy-Report': '1' } });
    await write('/api/app/host-setup/complete', {});
    const [agenda, privateQuestion, optional] = event.questions;
    const invitee = 'brief-invitee@example.test', alias = 'previous-address@example.test';
    const book = (email, days, value) => {
      const start = new Date(Date.now() + days * 86_400_000);
      start.setUTCHours(12, 0, 0, 0);
      return write('/api/app/bookings', { idempotencyKey: randomUUID(), eventTypeId: event.id,
        startAt: start.toISOString(), inviteeTimezone: 'UTC', name: 'Brief invitee', email, answers: {
          [agenda.key]: value, [privateQuestion.key]: 'PRIVATE-REFERENCE', [optional.key]: '',
        } }, { status: 201 });
    };
    const earlier = await book(alias, 2, 'Historic answers stay in the cited record');
    const stranger = await book('separate-client@example.test', 3, 'Unrelated appointment');
    const next = await book(invitee, 4, 'Review launch scope https://dial.example.test/manage/synthetic');
    const future = await book(invitee, 5, 'Future appointment');
    const yesterday = new Date(Date.now() - 86_400_000);
    const end = new Date(yesterday.getTime() + 30 * 60_000);
    // Age two real bookings in the disposable database to give the brief prior appointments.
    const fixtureDb = await preparation.database('DB');
    const past = fixtureDb.prepare(`UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=?,host_date=? WHERE id=?`);
    for (const booking of [earlier, stranger]) await past.bind(yesterday.toISOString(), end.toISOString(),
      yesterday.toISOString(), end.toISOString(), yesterday.toISOString().slice(0, 10), booking.occurrence.id).run();
    await write(`/api/app/bookings/${earlier.id}/attendance`, { status: 'attended', note: 'Private historical attendance note' });
    await write('/api/app/clients/merge', { source: alias, target: invitee });
    const edited = await write(eventPath, { ...event,
      questions: [...event.questions, question('Required document', { required: true })] }, { method: 'PATCH' });

    const bookingPath = `/app/bookings/${next.id}`, answerSource = `${bookingPath}#intake-answer-${agenda.key}`;
    const eventSource = `/app/event-types/${event.id}/advanced`, priorSource = `/app/bookings/${earlier.id}`;
    const record = await context.personJson(`/api${bookingPath}`);
    const brief = record.preMeetingBrief;
    assert.deepEqual(brief.answers, [{ key: agenda.key, label: agenda.label, value: record.answers.find(answer => answer.key === agenda.key).value, source: answerSource }]);
    assert.deepEqual(brief.missingAnswers, [optional, edited.questions.at(-1)].map(q => ({ key: q.key, label: q.label, required: q.required, source: eventSource })));
    const prior = await context.personJson(`/api${priorSource}`);
    assert.deepEqual(brief.previousAppointments, [{ title: prior.eventTitle, startAt: prior.occurrence.startAt,
      state: prior.state, attendance: prior.attendance.status, source: priorSource }]);

    const sourcePage = await context.personRequest(bookingPath);
    assert.equal(sourcePage.status, 200);
    const html = await sourcePage.text();
    assert.match(html, /<h2[^>]*>Pre-meeting brief<\/h2>/);
    for (const source of [answerSource, eventSource, priorSource]) assert.ok(html.includes(`href="${source}"`), `booking page links to ${source}`);
    assert.ok(html.includes(`id="intake-answer-${agenda.key}"`));
    for (const source of [eventSource, priorSource]) {
      const cited = await context.personRequest(source);
      assert.equal(cited.status, 200, `the operator can open ${source}`);
      await cited.body?.cancel();
    }
    const signedOut = await request(origin + `/api${bookingPath}`);
    assert.equal(signedOut.status, 401);
    assert.doesNotMatch(await signedOut.text(), /Review launch scope|previousAppointments/);

    const tool = (name, args, token) => context.mcp('tools/call', { name, arguments: args }, { token });
    const full = await tool('dial.bookings.brief', { id: next.id });
    assert.notEqual(full.result?.isError, true);
    assert.equal(full.result._meta['com.runeditrun/untrusted'], true);
    const expected = { ...brief, answers: [{ ...brief.answers[0], value: 'Review launch scope [link omitted]' }] };
    assert.deepEqual(full.result.structuredContent, expected);
    for (const excluded of [stranger.id, future.id, 'Historic answers', 'PRIVATE-REFERENCE', 'Private historical attendance note', '/manage/']) {
      assert.equal(JSON.stringify(full.result).includes(excluded), false, excluded);
    }
    const restricted = await accessToken(context, { scope: 'dial:brief:read' });
    const narrow = await tool('dial.bookings.brief', { id: next.id }, restricted);
    assert.notEqual(narrow.result?.isError, true);
    assert.deepEqual(narrow.result.structuredContent, { answers: expected.answers, missingAnswers: expected.missingAnswers });
    assert.equal(JSON.stringify(narrow.result).includes(earlier.id), false);
    const requestedHistory = await tool('dial.bookings.brief', { id: next.id, includeHistory: true }, restricted);
    assert.deepEqual(requestedHistory.result?.structuredContent, narrow.result.structuredContent);
    assert.equal(errorCode(await tool('dial.clients.history', { email: invitee }, restricted)), 'insufficient_scope');
    assert.equal(errorCode(await tool('dial.bookings.read', { id: earlier.id }, restricted)), 'insufficient_scope');
    const existingRead = await accessToken(context, { scope: 'dial:read' });
    assert.equal(errorCode(await tool('dial.bookings.brief', { id: next.id }, existingRead)), 'insufficient_scope');
    const foreignBusiness = await accessToken(context, { business: 'another-company' });
    assert.equal((await tool('dial.bookings.brief', { id: next.id }, foreignBusiness)).status, 401);

    // Move-in preserves answer text with provider-specific keys. It cannot establish current question privacy.
    await fixtureDb.prepare('UPDATE bookings SET imported=1 WHERE id=?').bind(future.id).run();
    await fixtureDb.prepare('UPDATE booking_answers SET question_key=? WHERE booking_id=? AND question_key=?')
      .bind('imported_0', future.id, agenda.key).run();
    const importedPath = `/app/bookings/${future.id}`;
    const importedBrief = { answers: [], missingAnswers: [], intakeUnavailable: { reason: 'imported', source: importedPath } };
    const importedAgent = await tool('dial.bookings.brief', { id: future.id }, restricted);
    assert.deepEqual(importedAgent.result?.structuredContent, importedBrief);
    const importedPage = await context.personRequest(importedPath);
    assert.equal(importedPage.status, 200);
    const importedHtml = await importedPage.text();
    assert.match(importedHtml, /Dial can’t check imported answers against the current questions/);
    assert.match(importedHtml, /id="intake-answer-imported_0"[^>]*>.*Future appointment/);
    assert.doesNotMatch(importedHtml, /Missing intake answers/);

    await write(eventPath, undefined, { method: 'DELETE', status: 204 });
    const orphan = await context.personJson(`/api${bookingPath}`);
    assert.deepEqual(orphan.answers, record.answers, 'event deletion preserves the original booking answers');
    assert.deepEqual(orphan.preMeetingBrief, { answers: [], missingAnswers: [],
      intakeUnavailable: { reason: 'event_type_missing', source: bookingPath }, previousAppointments: brief.previousAppointments });
  } finally {
    await hosted.close();
  }
}

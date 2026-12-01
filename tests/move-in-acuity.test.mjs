import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { contract } from './contract.mjs';
import { assertReport } from './move-in/report-validator.mjs';
import { runtime } from './move-in/runtime.mjs';

async function result(response, expected = 200) {
  assert.equal(response.status, expected, await response.clone().text());
  return response.json();
}

async function complete(rt, current, state) {
  for (let attempt = 0; current.job.state !== state && attempt < 20; attempt++) {
    current = await result(await rt.api(`/api/app/move-in/jobs/${current.job.id}/resume`, { method: 'POST' }));
  }
  assert.equal(current.job.state, state);
  return current;
}

async function assertSilent(rt) {
  assert.deepEqual(rt.calls, []);
  assert.equal((await result(await rt.api('/__fixtures/queue-count'))).queueCalls, 0);
  const tables = (await rt.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).results;
  for (const { name } of tables.filter(row => /delivery|outbox|reminder|calendar|meeting|mail_dispatch/u.test(row.name))) {
    assert.equal((await rt.db.prepare(`SELECT count(*) AS n FROM "${name}"`).first()).n, 0, name);
  }
}

contract('MIGRATE-002', 'the owner previews and imports an Acuity CSV silently, safely replays it, and undoes the import', async () => {
  const bytes = await readFile(new URL('./move-in/fixtures/acuity-appointments.csv', import.meta.url));
  const files = [{ name: 'Acuity Appointments.csv', bytes }];
  const rt = await runtime();
  try {
    const profile = await result(await rt.api('/api/app/profile', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        handle: 'dial-host', name: 'Dial Host', title: 'Example', biography: 'The existing Dial host stays in place during the import.', timezone: 'UTC', focusAreas: [], socialProof: [],
      }),
    }));
    const beforeProfile = await result(await rt.api('/api/app/profile'));
    assert.equal(profile.id, beforeProfile.id);
    assert.equal((await rt.upload('preview', files, { uploadIdentity: 'invalid' })).status, 400);
    const preview = await rt.upload('preview', files);
    assert.equal(preview.headers.get('cache-control'), 'no-store');
    const { report, acuityIntake } = await result(preview);
    assertReport(report);
    assert.equal(report.sourceUser.name, 'Acuity Scheduling CSV');
    assert.equal(report.hostZone, 'UTC');
    assert.equal(report.capturedAt, null);
    assert.deepEqual(report.bookingCounts, {
      read: 6, toImport: 2, past: 1, cancelled: 1, severalInvitees: 0, skippedEvent: 0, overlapping: 1, invalid: 1, movedAtSource: 0,
    });
    assert.equal(report.counts.questions.imported, 2);
    assert.deepEqual(report.items.filter(item => item.kind === 'questions').map(item => item.name), ['Intake goal', 'Intake goal']);
    assert.deepEqual(acuityIntake.map(appointment => [appointment.name, appointment.answers[0].answer]), [
      ['Ada Example', 'A useful, accessible\nworkspace'], ['Lin Example', 'Bring "the revisions".'],
    ]);
    assert.ok(!JSON.stringify(report).includes('the revisions'), 'Answer values stay out of the downloadable report');
    assert.ok(report.items.some(item => item.bookingOutcome === 'invalid' && /daylight-saving/u.test(item.reason)));
    for (const name of ['Calendar', 'Paid?', 'Certificate Code', 'Notes', 'Schedule', 'Intake form setup', 'Location, padding and price settings']) {
      assert.ok(report.items.some(item => item.name === name && item.outcome === 'skipped'), name);
    }
    assert.deepEqual(report.events.map(event => event.mapped.tables.event_types[0].title).sort(), ['Consultation', 'Follow-up']);
    assert.deepEqual(await result(await rt.api('/api/app/bookings')), []);
    assert.deepEqual(await result(await rt.api('/api/app/event-types')), []);
    assert.deepEqual((await result(await rt.api('/api/app/move-in/jobs'))).jobs, []);
    await assertSilent(rt);

    const applied = await complete(rt, await result(await rt.upload('apply', files, {
      fingerprint: report.fingerprint, acknowledged: true,
    })), 'completed');
    const bookings = (await result(await rt.api('/api/app/bookings'))).sort((a, b) => a.occurrence.startAt.localeCompare(b.occurrence.startAt));
    assert.deepEqual(bookings.map(booking => ({
      title: booking.eventTitle, zone: booking.inviteeTimezone, location: booking.locationValue,
      start: booking.occurrence.startAt, end: booking.occurrence.endAt,
      answers: booking.answers.map(answer => [answer.label, answer.value]),
    })), [
      { title: 'Consultation', zone: 'America/New_York', location: '', start: '2027-01-05T15:00:00.000Z', end: '2027-01-05T15:30:00.000Z', answers: [['Intake goal', 'A useful, accessible\nworkspace']] },
      { title: 'Follow-up', zone: 'America/New_York', location: '', start: '2027-07-05T14:00:00.000Z', end: '2027-07-05T14:45:00.000Z', answers: [['Intake goal', 'Bring "the revisions".']] },
    ]);
    assert.ok(bookings.every(booking => booking.imported === 1));
    const types = await result(await rt.api('/api/app/event-types'));
    assert.deepEqual(types.map(type => [type.title, type.status, type.durationMinutes]).sort(), [
      ['Consultation', 'draft', 30], ['Follow-up', 'draft', 45],
    ]);
    await assertSilent(rt);

    const renamed = [{ ...files[0], name: 'Acuity Appointments (1).csv' }];
    const repeated = await result(await rt.upload('preview', renamed));
    assert.equal(repeated.report.state, 'already here');
    const reapplied = await result(await rt.upload('apply', renamed, { fingerprint: repeated.report.fingerprint, acknowledged: true }));
    assert.equal(reapplied.job.id, applied.job.id);
    assert.equal((await result(await rt.api('/api/app/bookings'))).length, 2);
    assert.equal((await result(await rt.api('/api/app/event-types'))).length, 2);
    await assertSilent(rt);

    await complete(rt, await result(await rt.api(`/api/app/move-in/jobs/${applied.job.id}/undo`, { method: 'POST' })), 'undone');
    assert.deepEqual(await result(await rt.api('/api/app/bookings')), []);
    assert.deepEqual(await result(await rt.api('/api/app/event-types')), []);
    assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM booking_answers').first()).n, 0);
    assert.deepEqual(await result(await rt.api('/api/app/profile')), beforeProfile);
    await assertSilent(rt);
  } finally {
    await rt.close();
  }
});

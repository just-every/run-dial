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
    const withoutProfile = await result(await rt.upload('preview', files), 400);
    assert.match(withoutProfile.error.message, /Save your workspace host profile/u);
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
    const { report, acuityIntake, uploadIdentity } = await result(preview);
    assertReport(report);
    assert.equal(report.sourceUser.name, 'Acuity Scheduling CSV');
    assert.equal(report.hostZone, 'UTC');
    assert.equal(report.capturedAt, null);
    assert.deepEqual(report.bookingCounts, {
      read: 6, toImport: 2, past: 1, cancelled: 1, severalInvitees: 0, skippedEvent: 0, overlapping: 1, invalid: 1, movedAtSource: 0,
    });
    assert.deepEqual(report.counts.questions, { read: 6, imported: 2, changed: 0, skipped: 4, rejected: 0 });
    const skippedAnswers = report.items.filter(item => item.kind === 'questions' && item.outcome === 'skipped');
    for (const reason of ['Already past', 'Cancelled in source', 'daylight-saving', 'Overlapping confirmed']) {
      assert.ok(skippedAnswers.some(item => item.name === 'Intake goal' && item.reason.includes(reason)), reason);
    }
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

    const otherWorkspace = await runtime();
    try {
      const denied = await result(await otherWorkspace.upload('preview', files, { uploadIdentity }), 400);
      assert.equal(denied.acuityIntake, undefined);
      assert.equal(denied.uploadIdentity, undefined);
      assert.equal((await otherWorkspace.api(`/api/app/move-in/jobs/${applied.job.id}`)).status, 400);
      assert.deepEqual((await result(await otherWorkspace.api('/api/app/move-in/jobs'))).jobs, []);
      assert.deepEqual(await result(await otherWorkspace.api('/api/app/bookings')), []);
    } finally {
      await otherWorkspace.close();
    }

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

contract('MIGRATE-002', 'Acuity CSV fields described in its export guide are mapped or reported and ambiguous zones are refused', async () => {
  const question = 'What would you like your practitioner to know about your appointment, including accessibility needs and any changes we should prepare for?';
  const headers = [
    'Start time and date', 'End time and date', 'Time zone', 'Client first name', 'Client last name',
    'Phone number', 'Email address', 'Appointment type', 'Calendar', 'Price',
    'If the appointment was paid', 'Amount paid online', 'Discount codes used', 'Notes', 'Date scheduled',
    'Label', 'If the appointment was scheduled by a client or an Acuity user', 'Appointment ID', question, 'Long answer',
  ];
  const rows = [
    ['01/09/2027 10:15 AM', '01/09/2027 10:45 AM', 'America/New_York', 'Sal', 'Example',
      '5551234567', 'sal@example.test', 'Consultation', 'First calendar', '$50.00',
      'Yes', '$50.00', 'EXAMPLE-DISCOUNT', 'Private note', '12/10/2026 10:15 AM',
      'Priority', 'Acuity user', '60101', '  Quiet waiting area, please.  ', 'x'.repeat(4001)],
    ['01/12/2027 10:15 AM', '01/12/2027 10:45 AM', 'CST', 'Su', 'Example',
      '', 'su@example.test', 'Consultation', '', '', '', '', '', '', '', '', '', '60102', 'Keep in source', ''],
    ['01/15/2027 10:15 AM', '01/15/2027 10:45 AM', 'America/New_York', 'Kim', 'Example',
      '', 'kim@example.test', 'Consultation', '', '', '', '', '', '', '', '', '', '60103', 'Keep in source', ''],
  ];
  const csv = [headers, ...rows].map(row => row.map(value => `"${value.replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const files = [{ name: 'Appointments (1).CSV', bytes: Buffer.from(csv) }];
  const rt = await runtime();
  try {
    await result(await rt.api('/api/app/profile', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        handle: 'dial-host', name: 'Dial Host', title: 'Example', biography: 'Independent scheduling practice.',
        timezone: 'UTC', focusAreas: [], socialProof: [],
      }),
    }));
    const { report, acuityIntake } = await result(await rt.upload('preview', files));
    assertReport(report);
    assert.equal(report.bookingCounts.toImport, 1);
    assert.equal(report.bookingCounts.invalid, 2);
    assert.ok(report.items.some(item => item.name === 'Cancellation status' && /Rows without a cancellation status: 3.*export again/u.test(item.reason)));
    assert.ok(report.items.some(item => item.bookingOutcome === 'invalid' && /valid Acuity time zone/u.test(item.reason)));
    assert.ok(report.items.some(item => item.bookingOutcome === 'invalid' && /Recover the source Date Scheduled/u.test(item.reason)));
    for (const name of headers.slice(5, 17).filter(field => !['Email address', 'Appointment type', 'Date scheduled'].includes(field))) {
      assert.ok(report.items.some(item => item.name === name && item.outcome === 'skipped' && /60101/u.test(item.reason)), name);
    }
    assert.ok(report.items.some(item => item.kind === 'questions' && item.name === 'Long answer' && item.outcome === 'skipped'));
    assert.deepEqual(acuityIntake.map(({ startAt, answers }) => ({ startAt, answers })), [{
      startAt: '2027-01-09T15:15:00.000Z', answers: [{ question, answer: '  Quiet waiting area, please.  ' }],
    }]);
    await complete(rt, await result(await rt.upload('apply', files, { fingerprint: report.fingerprint, acknowledged: true })), 'completed');
    const bookings = await result(await rt.api('/api/app/bookings'));
    assert.equal(bookings.length, 1);
    const [booking] = bookings;
    assert.deepEqual(booking.answers.map(({ label, value }) => ({ label, value })), [{ label: question, value: '  Quiet waiting area, please.  ' }]);
    assert.equal((await rt.db.prepare('SELECT created_at FROM bookings').first()).created_at, '2026-12-10T15:15:00.000Z');
    await assertSilent(rt);
  } finally {
    await rt.close();
  }
});

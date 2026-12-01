import assert from 'node:assert/strict';

const localHour = (instant, zone) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(instant));
const weeks = (startMinute, endMinute) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute, endMinute }));

export async function collectiveJourney(rt) {
  await rt.data('/__fixtures/setup', {});
  const roster = '/api/app/teams/collective/hosts';
  const hostInputs = [
    { name: 'Pacific host', timezone: 'America/Los_Angeles', windows: weeks(540, 720) },
    { name: 'Central host', timezone: 'America/Chicago', windows: weeks(690, 810) },
    { name: 'Eastern host', timezone: 'America/New_York', windows: weeks(720, 870) },
    { name: 'Second Eastern host', timezone: 'America/New_York', windows: weeks(600, 960) },
  ];
  const unauthorized = await rt.api(roster, { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify(hostInputs[0]) });
  assert.equal(unauthorized.status, 401);
  await unauthorized.arrayBuffer();
  await rt.data(roster, { ...hostInputs[0], timezone: 'Invalid/Zone' }, 400);
  const hosts = [];
  for (const input of hostInputs) hosts.push(await rt.data(roster, input, 201));
  const [pacific, central, eastern, other] = hosts;
  const teams = [];
  for (const name of ['Client team', 'Review team']) teams.push(await rt.data('/api/app/teams', { name, eventTypeIds: [] }, 201));
  const [team, reviewTeam] = teams;
  const makeDraft = slug => rt.data('/api/app/event-types', {
    slug, title: slug, description: 'A collective booking test event.', durationMinutes: 30, durationOptionsMinutes: [30, 60], color: '#176b5a',
    locationType: 'fixed_link', locationLabel: 'Meeting room', locationValue: 'https://meeting.example.test/collective',
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30,
    minimumNoticeMinutes: 0, bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0,
    hostDayBookingLimit: null, questions: [], availability: weeks(0, 1440),
  }, 201);
  const [collective, contender, pair, unsupported] = await Promise.all([
    makeDraft('collective-demo'), makeDraft('collective-contender'), makeDraft('collective-pair'), makeDraft('collective-unsupported'),
  ]);
  const collectivePath = (team, event) => `/api/app/teams/${team.id}/collective/${event.id}`;
  const firstConfig = { requiredHostIds: [pacific.id, central.id], optionalHostIds: [eastern.id], minimumOptional: 1 };
  const pairConfig = { requiredHostIds: [pacific.id, central.id], optionalHostIds: [], minimumOptional: 0 };
  const save = (team, event, config, status = 200) => rt.data(collectivePath(team, event), config, status, 'PUT');
  const publish = (team, event) => rt.data(collectivePath(team, event) + '/publish', {});
  await save(team, collective, { ...firstConfig, optionalHostIds: [pacific.id] }, 400);
  await save(team, collective, { ...firstConfig, minimumOptional: 2 }, 400);
  await save(team, collective, { ...firstConfig, optionalHostIds: ['0'.repeat(26)] }, 409);
  await rt.data(`/api/app/event-types/${unsupported.id}/approval`, { required: true, windowHours: 24 }, 200, 'PUT');
  await save(team, unsupported, pairConfig, 409);
  await save(team, collective, firstConfig);
  await save(reviewTeam, contender, { requiredHostIds: [eastern.id, other.id], optionalHostIds: [], minimumOptional: 0 });
  await save(team, pair, pairConfig);

  const publicCall = async (path, body, expected = 200, client = 200) => {
    const response = await rt.api(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: '', 'CF-Connecting-IP': `192.0.2.${client}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.ok([expected].flat().includes(response.status), `${body === undefined ? 'GET' : 'POST'} ${path.split('?')[0].replace(/\/manage\/[^/]+/u, '/manage/[redacted]')} got ${response.status}, expected ${expected}`);
    return { status: response.status, body: await response.json() };
  };
  const publicData = async (...args) => (await publicCall(...args)).body;
  const door = event => `/api/public/book/dial-host/${event.slug}`;
  const metadata = `/api/public/events/dial-host/${collective.slug}`;
  await publicData(metadata, undefined, 404);
  await publish(team, collective);
  await publish(reviewTeam, contender);
  await publish(team, pair);
  const draftCopy = await rt.data(`/api/app/event-types/${collective.id}/duplicate`, {}, 201);
  assert.equal(draftCopy.status, 'draft');
  const rosterEvents = (await rt.data('/api/app/teams/collective')).events;
  const assignment = rosterEvents.find(item => item.eventTypeId === collective.id);
  const copied = rosterEvents.find(item => item.eventTypeId === draftCopy.id);
  assert.ok(copied, 'duplicating a collective event preserves its host assignment');
  assert.notEqual(copied.revision, assignment.revision);
  assert.deepEqual(copied, { ...assignment, eventTypeId: draftCopy.id, revision: copied.revision });
  await rt.data(collectivePath(reviewTeam, draftCopy) + '/publish', {}, 404);
  await save(reviewTeam, draftCopy, pairConfig, 409);
  await publicData(`/api/public/events/dial-host/${draftCopy.slug}`, undefined, 404);
  await publish(team, draftCopy);
  const approvalConflict = await rt.data(`/api/app/event-types/${collective.id}/approval`, { required: true, windowHours: 24 }, 409, 'PUT');
  assert.equal(approvalConflict.error.code, 'collective_configuration_unsupported');
  const published = await publicData(metadata);
  const serialized = JSON.stringify(published);
  for (const host of hosts) {
    assert.equal(serialized.includes(host.id), false);
    assert.equal(serialized.includes(host.name), false);
  }

  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const at = (day, hour, minute = 0) => {
    const instant = new Date(Date.parse(week) + day * 86400000 + 18 * 3600000);
    instant.setUTCHours(instant.getUTCHours() + hour - localHour(instant, 'America/New_York'), minute);
    return instant.toISOString();
  };
  const availability = async (event, duration = 30) => (await publicData(`${door(event)}/availability?week=${week}&durationMinutes=${duration}`)).slots.map(slot => slot.startAt);
  const thirty = await availability(collective);
  assert.deepEqual(await availability(draftCopy), thirty);
  assert.deepEqual(thirty.filter(start => start.slice(0, 10) === week), [at(0, 12, 30), at(0, 13), at(0, 13, 30), at(0, 14)]);
  const sixty = await availability(collective, 60);
  assert.deepEqual(sixty.filter(start => start.slice(0, 10) === week), [at(0, 12, 30), at(0, 13), at(0, 13, 30)]);
  const select = async (path, startAt, client, durationMinutes = 30) => (await publicData(path + '/selection', { startAt, inviteeTimezone: 'UTC', durationMinutes }, 201, client)).nonce;
  const payload = (nonce, startAt, client, durationMinutes = 30) => ({
    nonce, startAt, inviteeTimezone: 'UTC', durationMinutes, name: `Guest ${client}`, email: `collective-${client}@example.test`, answers: {},
  });
  const confirm = (event, data, expected, client) => publicCall(door(event) + '/confirm', data, expected, client);
  const detail = booking => rt.data(`/api/app/bookings/${booking.bookingReference}`);

  // The two events share only the Eastern host. Both invitees reach confirmation with valid nonces.
  const raceAt = at(0, 12, 30);
  const raceEvents = [collective, contender];
  const raceInputs = await Promise.all(raceEvents.map(async (event, index) => payload(await select(door(event), raceAt, index + 1), raceAt, index + 1)));
  const outcomes = await Promise.all(raceEvents.map((event, index) => confirm(event, raceInputs[index], [201, 409], index + 1)));
  assert.deepEqual(outcomes.map(result => result.status).sort(), [201, 409]);
  assert.equal(outcomes.find(result => result.status === 409).body.error.code, 'slot_taken');
  const winningIndex = outcomes.findIndex(result => result.status === 201);
  const winner = outcomes[winningIndex].body;
  assert.equal((await detail(winner)).collectiveHosts.length, winningIndex === 0 ? 3 : 2);
  assert.equal((await rt.db.prepare('SELECT count(*) AS count FROM bookings').first()).count, 1);
  assert.equal((await rt.db.prepare('SELECT count(*) AS count FROM collective_booking_hosts').first()).count, winningIndex === 0 ? 3 : 2);
  const replay = (await confirm(raceEvents[winningIndex], raceInputs[winningIndex], 200, winningIndex + 1)).body;
  assert.ok(replay.bookingReference === winner.bookingReference && replay.manageUrl === winner.manageUrl, 'a replay keeps the original booking and capability');

  // Separate hosts can be confirmed at the same instant.
  const independentAt = at(1, 13);
  const independent = await Promise.all([pair, contender].map(async (event, index) => {
    const client = index + 10;
    const nonce = await select(door(event), independentAt, client);
    return confirm(event, payload(nonce, independentAt, client), 201, client);
  }));
  assert.equal(independent.length, 2);

  await save(team, collective, { ...firstConfig, optionalHostIds: [eastern.id, other.id] });
  await rt.data(roster + '/' + eastern.id, { ...hostInputs[2], windows: [] }, 200, 'PUT');
  assert.ok((await availability(collective, 60)).includes(at(2, 13)), 'a second optional host can meet the minimum by themselves');
  await rt.data(roster + '/' + eastern.id, hostInputs[2], 200, 'PUT');
  const original = at(2, 13);
  const booking = (await confirm(collective, payload(await select(door(collective), original, 20, 60), original, 20, 60), 201, 20)).body;
  assert.equal(booking.calendarState, 'not_required');
  assert.equal(booking.event.durationMinutes, 60);
  const calendar = await rt.api(new URL(booking.icsUrl).pathname, { headers: { cookie: '', 'CF-Connecting-IP': '192.0.2.20' } });
  assert.equal(calendar.status, 200);
  assert.equal((await calendar.text()).match(/BEGIN:VEVENT/g)?.length, 1);
  const assigned = async () => (await detail(booking)).collectiveHosts.map(host => host.id).sort();
  assert.deepEqual(await assigned(), [pacific.id, central.id, eastern.id].sort());
  // Changing the optional pool affects new bookings only. The stored Eastern host still attends this one.
  await save(team, collective, { ...firstConfig, optionalHostIds: [other.id] });
  const manage = '/api/public' + new URL(booking.manageUrl).pathname;
  const newTime = at(3, 13);
  for (const [index, host] of hosts.slice(0, 3).entries()) {
    const client = index + 30;
    const nonce = await select(manage + '/reschedule', newTime, client, 60);
    await rt.data(roster + '/' + host.id, { ...hostInputs[index], windows: [] }, 200, 'PUT');
    const slots = await publicData(`${manage}/reschedule/availability?week=${week}&durationMinutes=60`, undefined, 200, client);
    assert.equal(slots.slots.some(slot => slot.startAt === newTime), false);
    await publicData(manage + '/reschedule', { nonce, startAt: newTime, inviteeTimezone: 'UTC', durationMinutes: 60 }, 409, client);
    assert.equal((await detail(booking)).occurrence.startAt, original, 'the refused move leaves its original claims in place');
    await rt.data(roster + '/' + host.id, hostInputs[index], 200, 'PUT');
  }
  const nonce = await select(manage + '/reschedule', newTime, 40, 60);
  const moved = await publicData(manage + '/reschedule', { nonce, startAt: newTime, inviteeTimezone: 'UTC', durationMinutes: 60 }, 200, 40);
  assert.equal(moved.occurrence.startAt, newTime);
  assert.equal(Date.parse(moved.occurrence.endAt) - Date.parse(newTime), 60 * 60_000);
  assert.deepEqual(await assigned(), [pacific.id, central.id, eastern.id].sort());
  assert.ok((await availability(collective, 60)).includes(original), 'rescheduling frees the old hosts immediately');
  assert.equal((await availability(contender, 60)).includes(newTime), false, 'the moved Eastern host blocks another team');
  await publicData(manage + '/cancel', {}, 200, 40);
  assert.ok((await availability(contender, 60)).includes(newTime), 'cancellation releases the shared host');
  assert.equal((await rt.db.prepare("SELECT count(*) AS count FROM delivery_outbox WHERE kind = 'calendar_upsert'").first()).count, 0);
  const preview = await rt.data('/api/app/privacy/preview', { email: 'collective-20@example.test' });
  const erased = await rt.data('/api/app/privacy/erase', { email: 'collective-20@example.test', confirmation: preview.confirmation, expiresAt: preview.expiresAt });
  assert.equal(erased.localComplete, true);
  assert.equal((await rt.db.prepare('SELECT count(*) AS count FROM collective_booking_hosts WHERE booking_id = ?').bind(booking.bookingReference).first()).count, 0);
  assert.equal((await rt.data('/api/app/teams/collective')).hosts.length, 4);

}

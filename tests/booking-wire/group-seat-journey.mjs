import assert from 'node:assert/strict';
import { wireMail, recipient, textBody } from './mail-contracts.mjs';

const address = number => ['synthetic-dial-' + number, 'example.test'].join('@');
const tokenOf = receipt => new URL(receipt.manageUrl).pathname.split('/').at(-1);
const businessTables = ['bookings', 'booking_occurrences', 'booking_answers', 'booking_manage_tokens', 'booking_history', 'delivery_outbox', 'booking_payments', 'payment_holds', 'booking_approval_requests'];
const snapshot = async rt => Object.fromEntries(await Promise.all(businessTables.map(async table => [table, (await rt.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results])));

/** Native clients share a real slot ledger; only paid network edges are synthetic. */
export async function groupSeatJourney(rt, context) {
  await rt.data('/__fixtures/setup', {});
  const input = {
    slug: 'synthetic-dial-group', title: 'Group consultation', description: 'A shared consultation with private seat details.',
    durationMinutes: 30, groupCapacity: 3, color: '#176b5a', locationType: 'fixed_link',
    locationLabel: 'Meeting room', locationValue: 'https://meeting.example.test/synthetic-dial-601',
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30,
    minimumNoticeMinutes: 0, bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0,
    hostDayBookingLimit: null, questions: [{ kind: 'text', label: 'Private preparation', private: true, required: true, options: [] }],
    availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
  };
  const connected = await rt.data('/api/app/event-types', input, 409);
  assert.equal(connected.error.code, 'group_calendar_unsupported');
  assert.equal((await rt.data('/api/app/event-types')).some(event => event.slug === input.slug), false);
  const disconnected = await rt.api('/api/app/calendar/connection', { method: 'DELETE' });
  assert.equal(disconnected.status, 204); await disconnected.arrayBuffer();
  for (const capacity of [1, 1001]) await rt.data('/api/app/event-types', { ...input, slug: `synthetic-dial-invalid-${capacity}`, groupCapacity: capacity }, 400);
  for (const capacity of [2, 1000]) {
    const configured = await rt.data('/api/app/event-types', { ...input, slug: `synthetic-dial-capacity-${capacity}`, groupCapacity: capacity }, 201);
    assert.equal(configured.groupCapacity, capacity);
    assert.equal((await rt.data(`/api/app/event-types/${configured.id}`)).groupCapacity, capacity);
  }
  const group = await rt.data('/api/app/event-types', input, 201);
  assert.equal(group.groupCapacity, 3);
  const ordinary = await rt.data('/api/app/event-types', { ...input, slug: 'synthetic-dial-ordinary', groupCapacity: null }, 201);
  const refusedCombinations = [
    ['price', { amountCents: 500, durationPrices: [] }, 'group_payment_unsupported'],
    ['approval', { required: true, windowHours: 24 }, 'group_approval_unsupported'],
    ['guests', { guestLimit: 1 }, 'group_guest_unsupported'],
    ['payment-terms', { deposit: { kind: 'none' }, balanceDueHours: 24, freeWindowHours: 24, lateCancelFeeCents: 500, noShowFeeCents: 0 }, 'group_payment_unsupported'],
  ];
  for (const [setting, value, code] of refusedCombinations) {
    const before = await rt.data(`/api/app/event-types/${group.id}/${setting}`);
    const refused = await rt.data(`/api/app/event-types/${group.id}/${setting}`, value, 409, 'PUT');
    assert.equal(refused.error.code, code);
    assert.deepEqual(await rt.data(`/api/app/event-types/${group.id}/${setting}`), before, 'unsupported group combinations preserve the existing configuration');
  }
  await rt.data(`/api/app/event-types/${group.id}/publish`, {});
  await rt.data(`/api/app/event-types/${ordinary.id}/publish`, {});
  const anonymous = await rt.api(`/api/app/event-types/${group.id}`, { method: 'PATCH', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ ...input, groupCapacity: 2 }) });
  assert.equal(anonymous.status, 401); await anonymous.arrayBuffer();
  assert.equal((await rt.data(`/api/app/event-types/${group.id}`)).groupCapacity, 3);
  const publicCall = async (path, body, expected = 200, client = 1, method = body === undefined ? 'GET' : 'POST') => {
    // Independent clients avoid reusing aged loopback connections between the selection and confirmation bursts.
    const response = await rt.api(path, {
      method,
      headers: { cookie: '', connection: 'close', 'CF-Connecting-IP': `192.0.2.${client}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.ok((Array.isArray(expected) ? expected : [expected]).includes(response.status), `${method} native group door: expected ${expected}, received ${response.status}`);
    return response;
  };
  const publicData = async (...args) => (await publicCall(...args)).json();
  const base = `/api/public/book/dial-host/${group.slug}`, ordinaryBase = `/api/public/book/dial-host/${ordinary.slug}`;
  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const offers = () => publicData(`${base}/availability?week=${week}`, undefined, 200, 220);
  const offered = async startAt => (await offers()).slots.some(slot => slot.startAt === startAt);
  const initialSlots = (await offers()).slots;
  assert.ok(initialSlots.length >= 8);
  const startAt = initialSlots[1].startAt;
  const select = (at, client, door = base) => publicData(`${door}/selection`, { startAt: at, inviteeTimezone: 'UTC' }, 201, client);
  const composition = (event, nonce, at, number) => ({ nonce, startAt: at, inviteeTimezone: 'UTC', name: `Seat holder ${number}`, email: address(number), answers: { [event.questions[0].key]: `Private seat answer ${number}` } });
  const selected = await Promise.all([1, 2, 3, 4].map(client => select(startAt, client)));
  const payloads = selected.map((selection, index) => composition(group, selection.nonce, startAt, 610 + index));
  const seats = [];
  for (let index = 0; index < 3; index++) {
    seats.push(await publicData(`${base}/confirm`, payloads[index], 201, index + 1));
    assert.equal(await offered(startAt), index < 2, 'the public slot stays offered exactly until its third seat fills');
  }
  assert.equal(new Set(seats.map(seat => seat.bookingReference)).size, 3);
  assert.equal(new Set(seats.map(tokenOf)).size, 3);
  const beforeFourth = await snapshot(rt);
  await publicData(`${base}/confirm`, payloads[3], 409, 4);
  assert.deepEqual(await snapshot(rt), beforeFourth, 'a fourth preselected claim changes no booking, answer, authority or delivery');
  assert.deepEqual(await publicData(`${base}/confirm`, payloads[0], 200, 1), seats[0], 'nonce replay returns the original seat and manage capability');
  await publicData(`${base}/confirm`, { ...payloads[0], email: address(699) }, 409, 1);
  assert.deepEqual(await snapshot(rt), beforeFourth, 'replay and changed-payload refusal create no additional seat or notice');
  for (const [index, seat] of seats.entries()) {
    const own = await rt.data(`/api/app/bookings/${seat.bookingReference}`);
    assert.deepEqual(own.answers.map(answer => answer.value), [`Private seat answer ${610 + index}`]);
    const managed = await publicData(`/api/public/manage/${tokenOf(seat)}?bookingId=${seats[(index + 1) % 3].bookingReference}`, undefined, 200, index + 1);
    assert.equal(managed.bookingReference, seat.bookingReference, 'a foreign booking identifier cannot widen the bearer capability');
    const serialized = JSON.stringify(managed);
    for (const [other, otherSeat] of seats.entries()) if (other !== index) {
      assert.equal(serialized.includes(tokenOf(otherSeat)), false);
      assert.equal(serialized.includes(`Private seat answer ${610 + other}`), false);
      assert.equal(serialized.includes(address(610 + other)), false);
    }
    assert.equal(seat.calendarState, 'not_required');
    assert.equal(seat.meetingState, 'not_required');
  }
  await publicData('/api/public/manage/synthetic-dial-unrecognized-capability', undefined, 404, 219);
  await publicData('/api/public/manage/synthetic-dial-unrecognized-capability/cancel', {}, 404, 219);
  await rt.data('/__fixtures/deliver', {}); await rt.data('/__fixtures/deliver', {});
  let state = await rt.data('/wire/state');
  for (let index = 0; index < 3; index++) {
    const messages = wireMail(state).filter(mail => recipient(mail).includes(address(610 + index)));
    assert.equal(messages.length, 1, 'one confirmation reaches each admitted invitee');
    const message = JSON.stringify(messages[0]);
    assert.ok(textBody(messages[0]).includes(`Private seat answer ${610 + index}`));
    assert.ok(message.includes(tokenOf(seats[index])));
    for (let other = 0; other < 3; other++) if (other !== index) {
      assert.equal(message.includes(address(610 + other)), false);
      assert.equal(message.includes(`Private seat answer ${610 + other}`), false);
      assert.equal(message.includes(tokenOf(seats[other])), false);
    }
    const reminders = state.delivery_outbox.filter(row => row.booking_id === seats[index].bookingReference && row.kind === 'reminder' && JSON.parse(row.payload_json).recipientRole === 'invitee');
    assert.equal(reminders.length, 2);
    assert.deepEqual(reminders.map(row => (Date.parse(startAt) - Date.parse(row.next_attempt_at)) / 3600000).sort((left, right) => left - right), [1, 24]);
    for (const reminder of reminders) {
      assert.equal(JSON.parse(reminder.payload_json).to, address(610 + index));
      const due = await rt.api('/__fixtures/due', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: reminder.id }) });
      assert.equal(due.status, 204); await due.arrayBuffer();
      await rt.data('/__fixtures/deliver', { id: reminder.id });
      await rt.data('/__fixtures/deliver', { id: reminder.id });
    }
  }
  state = await rt.data('/wire/state');
  for (let index = 0; index < 3; index++) {
    const reminders = wireMail(state).filter(mail => recipient(mail).includes(address(610 + index)) && /^Reminder:/.test(mail.subject));
    assert.equal(reminders.length, 2, 'two due reminders reach only their own seat holder and never repeat');
    for (const message of reminders) {
      assert.ok(JSON.stringify(message).includes(tokenOf(seats[index])), 'the reminder carries only its own manage authority');
      for (let other = 0; other < 3; other++) if (other !== index) {
        assert.equal(JSON.stringify(message).includes(tokenOf(seats[other])), false);
        assert.equal(JSON.stringify(message).includes(address(610 + other)), false);
        assert.equal(JSON.stringify(message).includes(`Private seat answer ${610 + other}`), false);
      }
    }
  }
  assert.equal(state.delivery_outbox.some(row => row.kind.startsWith('calendar_')), false, 'calendar-optional group admission creates no provider event commands');
  const ordinaryRefusal = await snapshot(rt);
  await publicData(`${ordinaryBase}/selection`, { startAt, inviteeTimezone: 'UTC' }, 409, 210);
  assert.deepEqual(await snapshot(rt), ordinaryRefusal, 'an ordinary booking cannot overlap an occupied group slot');
  const controlStart = initialSlots[4].startAt;
  const ordinarySelection = await select(controlStart, 211, ordinaryBase);
  const control = await publicData(`${ordinaryBase}/confirm`, composition(ordinary, ordinarySelection.nonce, controlStart, 620), 201, 211);
  await publicData(`${base}/selection`, { startAt: controlStart, inviteeTimezone: 'UTC' }, 409, 212);
  const concurrentStart = initialSlots[7].startAt;
  const concurrentSelections = await Promise.all(Array.from({ length: 50 }, (_, index) => select(concurrentStart, 50 + index)));
  const concurrentPayloads = concurrentSelections.map((selection, index) => composition(group, selection.nonce, concurrentStart, 700 + index));
  const results = await Promise.all(concurrentPayloads.map((payload, index) => publicCall(`${base}/confirm`, payload, [201, 409], 50 + index)));
  const admitted = [];
  for (const [index, result] of results.entries()) {
    if (result.status === 201) admitted.push({ index, receipt: await result.json() });
    else await result.arrayBuffer();
  }
  assert.equal(admitted.length, 3, 'fifty concurrent confirmations admit exactly the three available seats');
  const current = await rt.db.prepare("SELECT b.id FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.event_type_id=? AND b.state IN ('confirmed','rescheduled') AND o.start_at=?").bind(group.id, concurrentStart).all();
  assert.deepEqual(new Set(current.results.map(row => row.id)), new Set(admitted.map(row => row.receipt.bookingReference)));
  assert.equal(await offered(concurrentStart), false);
  const full = await snapshot(rt);
  for (const winner of admitted) assert.deepEqual(await publicData(`${base}/confirm`, concurrentPayloads[winner.index], 200, 50 + winner.index), winner.receipt);
  assert.deepEqual(await snapshot(rt), full, 'replayed winning concurrent claims do not exceed the seat count');
  const replayStart = initialSlots[13].startAt;
  for (let index = 0; index < 2; index++) {
    const selectedSeat = await select(replayStart, 180 + index);
    await publicData(`${base}/confirm`, composition(group, selectedSeat.nonce, replayStart, 760 + index), 201, 180 + index);
  }
  const repeatedSelection = await select(replayStart, 182);
  const repeatedPayload = composition(group, repeatedSelection.nonce, replayStart, 762);
  const simultaneous = await Promise.all(Array.from({ length: 8 }, () => publicCall(`${base}/confirm`, repeatedPayload, [200, 201], 182)));
  assert.equal(simultaneous.filter(response => response.status === 201).length, 1, 'simultaneous nonce copies claim the last seat once');
  const receipts = await Promise.all(simultaneous.map(response => response.json()));
  for (const receipt of receipts) assert.deepEqual(receipt, receipts[0], 'every concurrent nonce replay returns the same seat and capability after the slot fills');
  assert.equal((await rt.db.prepare("SELECT count(*) AS n FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.event_type_id=? AND b.state IN ('confirmed','rescheduled') AND o.start_at=?").bind(group.id, replayStart).first()).n, 3);
  const reduction = await rt.data(`/api/app/event-types/${group.id}`, { ...input, questions: group.questions, groupCapacity: 2 }, 409, 'PATCH');
  assert.equal(reduction.error.code, 'group_capacity_conflict');
  assert.equal((await rt.data(`/api/app/event-types/${group.id}`)).groupCapacity, 3);
  const movingToken = tokenOf(seats[1]);
  const beforeFullMove = await snapshot(rt);
  await publicData(`/api/public/manage/${movingToken}/reschedule/selection`, { startAt: concurrentStart, inviteeTimezone: 'UTC' }, 409, 2);
  assert.deepEqual(await snapshot(rt), beforeFullMove, 'moving an existing seat cannot exceed a different full slot');
  const moveStart = initialSlots[10].startAt;
  const moveSelection = await publicData(`/api/public/manage/${movingToken}/reschedule/selection`, { startAt: moveStart, inviteeTimezone: 'UTC' }, 201, 2);
  const moved = await publicData(`/api/public/manage/${movingToken}/reschedule`, { nonce: moveSelection.nonce, startAt: moveStart, inviteeTimezone: 'UTC', reason: 'Move one seat' }, 200, 2);
  assert.equal(moved.bookingReference, seats[1].bookingReference);
  assert.equal(moved.occurrence.startAt, moveStart);
  assert.equal(await offered(startAt), true, 'moving one seat frees its former slot');
  assert.equal(await offered(moveStart), true, 'the new slot still offers its other two seats');
  const returnSelection = await publicData(`/api/public/manage/${movingToken}/reschedule/selection`, { startAt, inviteeTimezone: 'UTC' }, 201, 2);
  const returned = await publicData(`/api/public/manage/${movingToken}/reschedule`, { nonce: returnSelection.nonce, startAt, inviteeTimezone: 'UTC', reason: 'Return one seat' }, 200, 2);
  assert.equal(returned.bookingReference, seats[1].bookingReference);
  assert.equal(await offered(startAt), false);
  assert.deepEqual((await rt.data(`/api/app/bookings/${seats[1].bookingReference}`)).answers.map(answer => answer.value), ['Private seat answer 611']);
  const cancelled = await publicData(`/api/public/manage/${tokenOf(seats[0])}/cancel`, { reason: 'Release one seat' }, 200, 1);
  assert.equal(cancelled.state, 'cancelled'); assert.equal(await offered(startAt), true);
  const onceCancelled = await snapshot(rt);
  await publicData(`/api/public/manage/${tokenOf(seats[0])}/cancel`, { reason: 'Release one seat' }, 200, 1);
  assert.deepEqual(await snapshot(rt), onceCancelled, 'repeated seat cancellation changes no other seat and creates no duplicate notice');
  const replacement = await publicData(`${base}/confirm`, payloads[3], 201, 4);
  assert.equal(await offered(startAt), false, 'one cancellation releases exactly one seat');
  for (const [index, seat] of seats.slice(1).entries()) assert.equal((await publicData(`/api/public/manage/${tokenOf(seat)}`, undefined, 200, 221)).state, index === 0 ? 'rescheduled' : 'confirmed');
  const controls = await Promise.all([seats[2], replacement, control].map(seat => rt.data(`/api/app/bookings/${seat.bookingReference}`)));
  const preview = await rt.data('/api/app/privacy/preview', { email: address(611) });
  assert.equal(preview.bookings, 1);
  const erased = await rt.data('/api/app/privacy/erase', { email: address(611), confirmation: preview.confirmation, expiresAt: preview.expiresAt });
  assert.equal(erased.localComplete, true);
  await publicData(`/api/public/manage/${tokenOf(seats[1])}`, undefined, 404, 2);
  await publicData(`${base}/confirm`, payloads[1], [404, 410], 2);
  assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM bookings WHERE id=?').bind(seats[1].bookingReference).first()).n, 0);
  for (const [index, seat] of [seats[2], replacement, control].entries()) {
    assert.deepEqual(await rt.data(`/api/app/bookings/${seat.bookingReference}`), controls[index], 'person erasure preserves group and ordinary control bookings with their answers and authority');
    assert.equal((await publicData(`/api/public/manage/${tokenOf(seat)}`, undefined, 200, 222)).bookingReference, seat.bookingReference);
  }
  assert.equal(await offered(startAt), true, 'erasing one invitee releases their occupied seat');
  const afterErasure = await snapshot(rt);
  await publicData(`${base}/confirm`, payloads[1], [404, 410], 2);
  assert.deepEqual(await snapshot(rt), afterErasure, 'captured confirmation replay cannot resurrect an erased invitee');
  const fresh = await select(startAt, 213);
  await publicData(`${base}/confirm`, composition(group, fresh.nonce, startAt, 621), 201, 213);
  assert.equal(await offered(startAt), false);
  const waitlistSlot = initialSlots.find(slot => slot.hostDate > week);
  const waitlistStart = waitlistSlot.startAt;
  await publicData(`${base}/waitlist-selection`, { startAt: waitlistStart }, 409, 223);
  const enabled = await rt.data(`/api/app/event-types/${group.id}`, { ...input, questions: group.questions, groupWaitlistEnabled: true }, 200, 'PATCH');
  assert.equal(enabled.groupWaitlistEnabled, true);
  const workshop = await rt.data(`/api/app/event-types/${group.id}/duplicate`, {}, 201);
  assert.equal(workshop.groupWaitlistEnabled, true, 'duplicating an event copies the waitlist setting');
  assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM group_waitlist_entries WHERE event_type_id=?').bind(workshop.id).first()).n, 0);
  await rt.data(`/api/app/event-types/${workshop.id}/publish`, {});
  const workshopBase = `/api/public/book/dial-host/${workshop.slug}`;
  const workshopOffers = () => publicData(`${workshopBase}/availability?week=${week}`, undefined, 200, 220);
  const waitingSelections = await Promise.all(Array.from({ length: 4 }, (_, index) => select(waitlistStart, 150 + index, workshopBase)));
  const waitingSeats = [];
  for (let index = 0; index < 3; index++) {
    waitingSeats.push(await publicData(`${workshopBase}/confirm`, composition(workshop, waitingSelections[index].nonce, waitlistStart, 790 + index), 201, 150 + index));
  }
  assert.equal((await workshopOffers()).slots.some(slot => slot.startAt === waitlistStart), false);
  assert.ok((await workshopOffers()).waitlistSlots.some(slot => slot.startAt === waitlistStart), 'the picker distinguishes full sessions with a waitlist');
  const signup = { startAt: waitlistStart, inviteeTimezone: 'UTC', email: address(800) };
  await publicData(`${workshopBase}/waitlist`, signup, 400, 223);
  await publicData(`${workshopBase}/waitlist`, { ...signup, nonce: 'x'.repeat(43) }, 409, 223);
  const signupSelection = client => publicData(`${workshopBase}/waitlist-selection`, { startAt: waitlistStart }, 201, client);
  const firstSignup = await signupSelection(223);
  const submitSignup = (number, nonce, client, status = 202) => publicData(`${workshopBase}/waitlist`, { ...signup, email: address(number), nonce }, status, client);
  await publicData(`${base}/waitlist`, { ...signup, startAt, nonce: firstSignup.nonce }, 409, 230);
  assert.deepEqual(await submitSignup(800, firstSignup.nonce, 223), { joined: true });
  await submitSignup(799, firstSignup.nonce, 223, 409);
  assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM group_waitlist_entries WHERE email=?').bind(address(799)).first()).n, 0);
  const expiredSignup = await signupSelection(224);
  await rt.db.prepare("UPDATE group_waitlist_signup_nonces SET expires_at='2000-01-01T00:00:00.000Z' WHERE event_type_id=?").bind(workshop.id).run();
  await submitSignup(799, expiredSignup.nonce, 224, 409);
  const join = async (number, client) => submitSignup(number, (await signupSelection(client)).nonce, client);
  await join(800, 229);
  await join(801, 224);
  await join(802, 225);
  assert.deepEqual(await join(790, 226), { joined: true }, 'signup does not reveal if an address already has a seat');
  assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM group_waitlist_entries WHERE email=?').bind(address(790)).first()).n, 0);
  const waitlistMail = async () => wireMail(await rt.data('/wire/state')).filter(mail => /^A seat opened for /.test(mail.subject));
  assert.equal((await waitlistMail()).length, 0);
  const release = `/api/public/manage/${tokenOf(waitingSeats[0])}/cancel`;
  await publicData(release, {}, 200, 150);
  await publicData(release, {}, 200, 150);
  assert.equal((await workshopOffers()).slots.some(slot => slot.startAt === waitlistStart), false, 'an ordinary selection cannot take a reserved seat');
  await publicData(`${workshopBase}/confirm`, composition(workshop, waitingSelections[3].nonce, waitlistStart, 793), 409, 153);
  const capacityEdit = { ...input, slug: workshop.slug, title: workshop.title, questions: workshop.questions, groupWaitlistEnabled: true, groupCapacity: 2 };
  assert.equal((await rt.data(`/api/app/event-types/${workshop.id}`, capacityEdit, 409, 'PATCH')).error.code, 'group_capacity_conflict', 'capacity cannot be cut below booked seats plus active offers');
  assert.equal((await rt.data(`/api/app/event-types/${workshop.id}`)).groupCapacity, 3);
  await rt.data('/__fixtures/deliver', {}); await rt.data('/__fixtures/deliver', {});
  let waitlistMessages = await waitlistMail();
  assert.equal(waitlistMessages.length, 1, 'cancellation and delivery replays send one offer');
  assert.deepEqual(recipient(waitlistMessages[0]), [address(800)]);
  const offerOf = mail => {
    const matched = textBody(mail).match(/https?:\/\/[^\s]+/);
    assert.ok(matched, 'the offer message carries a public booking link');
    const url = new URL(matched[0]);
    assert.equal(url.pathname, `/book/dial-host/${workshop.slug}`);
    return new URLSearchParams(url.hash.slice(1)).get('offer');
  };
  const firstOffer = offerOf(waitlistMessages[0]);
  const inspectOffer = (offer, status, client) => publicData(`${workshopBase}/waitlist-offer`, { offer }, status, client);
  const selectOffer = (offer, status, client, at = waitlistStart) => publicData(`${workshopBase}/selection`, { offer, startAt: at, inviteeTimezone: 'UTC' }, status, client);
  const first = await inspectOffer(firstOffer, 200, 223);
  assert.equal(first.startAt, waitlistStart);
  assert.ok(Date.parse(first.expiresAt) > Date.now() && Date.parse(first.expiresAt) - Date.now() <= 30 * 60_000, 'the offer has a 30-minute response window');
  await publicData(`${base}/waitlist-offer`, { offer: firstOffer }, 404, 223);
  await publicData(`${workshopBase.replace('/dial-host/', '/another-host/')}/waitlist-offer`, { offer: firstOffer }, 404, 223);
  await selectOffer(firstOffer, 404, 223, initialSlots[22].startAt);
  const expiringSelection = await selectOffer(firstOffer, 201, 223);
  assert.equal(expiringSelection.expiresAt, first.expiresAt);
  // Expire only the authority, then run the real scheduled and Queue handlers.
  await rt.db.prepare("UPDATE group_waitlist_entries SET expires_at='2000-01-01T00:00:00.000Z' WHERE event_type_id=? AND start_at=? AND email=?").bind(workshop.id, waitlistStart, address(800)).run();
  await inspectOffer(firstOffer, 410, 223);
  await publicData(`${workshopBase}/confirm`, composition(workshop, expiringSelection.nonce, waitlistStart, 800), 410, 223);
  const runCron = () => rt.data('/__fixtures/poll-cron', { now: new Date().toISOString() });
  await runCron(); await runCron();
  waitlistMessages = await waitlistMail();
  assert.equal(waitlistMessages.length, 2, 'expiry advances the queue once');
  assert.deepEqual(recipient(waitlistMessages[1]), [address(801)]);
  const secondOffer = offerOf(waitlistMessages[1]);
  const wrongEmail = await selectOffer(secondOffer, 201, 224);
  await publicData(`${workshopBase}/confirm`, composition(workshop, wrongEmail.nonce, waitlistStart, 899), 400, 224);
  const contenders = await Promise.all(Array.from({ length: 50 }, (_, index) => selectOffer(secondOffer, 201, 100 + index)));
  const claims = await Promise.all(contenders.map((item, index) => publicCall(`${workshopBase}/confirm`, composition(workshop, item.nonce, waitlistStart, 801), [201, 409, 410], 100 + index)));
  assert.equal(claims.filter(response => response.status === 201).length, 1, 'fifty distinct nonces for one offer claim at most one seat');
  const claimedSeat = await claims.find(response => response.status === 201).json();
  for (const response of claims.filter(response => response.status !== 201)) await response.arrayBuffer();
  await inspectOffer(secondOffer, 410, 224);
  const seatCount = await rt.db.prepare("SELECT count(*) AS n FROM bookings b JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.event_type_id=? AND b.state IN ('confirmed','rescheduled') AND o.start_at=?").bind(workshop.id, waitlistStart).first();
  assert.equal(seatCount.n, 3);
  await runCron();
  assert.equal((await waitlistMail()).length, 2, 'later entries do not receive an offer while the session is full');
  const queuedPreview = await rt.data('/api/app/privacy/preview', { email: address(802) });
  assert.equal(queuedPreview.waitlists, 1);
  const erasedWaitlist = await rt.data('/api/app/privacy/erase', { email: address(802), confirmation: queuedPreview.confirmation, expiresAt: queuedPreview.expiresAt });
  assert.equal(erasedWaitlist.localComplete, true);
  assert.equal((await rt.db.prepare('SELECT count(*) AS n FROM group_waitlist_entries WHERE email=?').bind(address(802)).first()).n, 0);
  await join(803, 225);
  const beforeSignup = await rt.data('/api/app/privacy/preview', { email: address(804) });
  await join(804, 226);
  await rt.data('/api/app/privacy/erase', { email: address(804), confirmation: beforeSignup.confirmation, expiresAt: beforeSignup.expiresAt }, 409);
  await publicData(`/api/public/manage/${tokenOf(waitingSeats[1])}/cancel`, {}, 200, 227);
  await rt.data(`/api/app/event-types/${workshop.id}/availability-overrides/${waitlistSlot.hostDate}`, { mode: 'closed', windows: [] }, 200, 'PUT');
  for (const seat of [waitingSeats[2], claimedSeat]) await publicData(`/api/public/manage/${tokenOf(seat)}/cancel`, {}, 200, 227);
  await rt.data('/api/app/booking-links', { kind: 'single_use', eventTypeId: ordinary.id, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), offeredStarts: [waitlistStart], holdHours: 1 }, 409);
  const expiredPending = await rt.db.prepare("UPDATE group_waitlist_entries SET expires_at='2000-01-01T00:00:00.000Z' WHERE event_type_id=? AND state='offered' AND email=?").bind(workshop.id, address(803)).run();
  assert.equal(expiredPending.meta.changes, 1, 'the other event was blocked by the active offer alone');
  assert.equal(await offered(waitlistStart), true, 'waiting for a closed group session does not occupy the host’s time for other events');
  const reopened = await select(waitlistStart, 228, ordinaryBase);
  await publicData(`${ordinaryBase}/confirm`, composition(ordinary, reopened.nonce, waitlistStart, 805), 201, 228);
  await runCron();
  assert.equal((await waitlistMail()).length, 2, 'a closed session does not issue another offer');

  context.diagnostic('PROBE EVENT-007 waitlist: full-session signup, exactly one cancellation offer, expiry and FIFO advancement in Cron and Queue, and fifty distinct selections for one offer stay within capacity.');
  context.diagnostic('PROBE EVENT-007 configuration: owner native event creation -> capacities 2 and 1000 round-trip, out-of-range 400, anonymous edit 401, connected calendar 409 without writes.');
  context.diagnostic('PROBE EVENT-007 claims: public native selection and confirmation -> three independent seats, fourth claim 409 unchanged, fifty concurrent confirmations admit exactly three, nonce replay returns its original seat.');
  context.diagnostic('PROBE EVENT-007 privacy and delivery: own manage capability -> own booking only; native synthetic mail edge -> one confirmation and two reminders per admitted invitee, no other seat answers or capabilities.');
  context.diagnostic('PROBE EVENT-007 cancellation: own native manage cancel twice -> one cancellation, one freed place and one replacement; ordinary and group overlaps refuse in both directions.');
  context.diagnostic('PROBE EVENT-007 erasure: native owner preview and erase -> one seat removed, captured nonce and manage capability refused, other group seats and ordinary control unchanged.');
}

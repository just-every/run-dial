import assert from 'node:assert/strict';
import { pollEvent,pollInput,pollLinks } from '../polls/fixture.mjs';
import { bookingMail, wireMail, recipient, textBody } from './mail-contracts.mjs';
export async function pollJourney({data,call,state,deliver,future,checks}){
 const event=await pollEvent(data,'synthetic-dial-1025'),base=`/api/public/book/dial-host/${event.slug}`;
 const slots=(await data(`${base}/availability?week=${future}`)).slots;
 const people=Array.from({length:4},(_,index)=>({name:`Planning participant ${index+1}`,email:index === 1 ? 'operator@dial.test' : `synthetic-dial-${1026+index}@example.test`}));
 const created=await data('/api/app/polls',pollInput(event,slots,people,true),201),host=await data(`/api/app/polls/${created.id}`);
 const links=pollLinks((await state()).delivery_outbox,created.id);assert.equal(links.length,4);
 const visible=await data(`${base}/availability?week=${future}`);for(const candidate of host.candidates)assert.ok(!visible.slots.some(s=>s.startAt===candidate.startAt));
 const domain=s=>Object.fromEntries(['meeting_polls','poll_candidates','poll_participants','poll_vote_tokens','poll_votes'].map(t=>[t,s[t]]));
 const before=domain(await state());const forged=(links[0].token[0]==='a'?'b':'a')+links[0].token.slice(1);
 await call(`/api/public/polls/${created.id}/votes`,{token:forged,votes:host.candidates.map(c=>({candidateId:c.id,choice:'yes'}))},404);assert.deepEqual(domain(await state()),before);
 for(const link of links){const own=await data(`/api/public/polls/${created.id}?token=${link.token}`);assert.equal(Object.hasOwn(own,'tally'),false);assert.equal(Object.hasOwn(own,'participants'),false);const saved=await data(`/api/public/polls/${created.id}/votes`,{token:link.token,votes:host.candidates.map(c=>({candidateId:c.id,choice:'yes'}))});await call(`/api/public/polls/${created.id}/votes`,{token:link.token,votes:host.candidates.map(c=>({candidateId:c.id,choice:'no'}))},404);link.token=saved.token;}
 const changed=await data(`/api/public/polls/${created.id}/votes`,{token:links[0].token,votes:host.candidates.map(c=>({candidateId:c.id,choice:'if_needed'}))});links[0].token=changed.token;
 await data(`/api/app/polls/${created.id}/tally`,{show:true});const tally=(await data(`/api/public/polls/${created.id}?token=${links[0].token}`)).tally;assert.ok(tally.every(t=>t.yes===3&&t.ifNeeded===1&&t.no===0));
 await deliver();await deliver();const mail=wireMail(await state()).filter(m=>textBody(m).includes(`/poll/${created.id}?`));for(const person of people)assert.equal(mail.filter(m=>recipient(m).includes(person.email)).length,1,'each participant invitation sends once at the synthetic mail edge');
 const [busy, winner] = host.candidates;
 const path = `/api/app/polls/${created.id}/book`;
 const anonymous = await fetch(process.env.DIAL_REVIEW_ORIGIN + path, {
   method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.DIAL_REVIEW_ORIGIN },
   body: JSON.stringify({ candidateId: winner.id }),
 });
 assert.equal(anonymous.status, 401);
 const other = await data('/api/app/polls', pollInput(event, slots.slice(4), [people[0]], true), 201);
 const otherPoll = await data(`/api/app/polls/${other.id}`);
 const foreignCandidate = otherPoll.candidates[0];
 await call(path, { candidateId: foreignCandidate.id }, 404);

 const busyEventId = 'synthetic-dial-poll-newly-busy';
 await data('/wire/event', { id: busyEventId, payload: {
   id: busyEventId, status: 'confirmed', summary: 'An external appointment',
   start: { dateTime: busy.startAt }, end: { dateTime: busy.endAt },
 } });
 const beforeRefusal = await state();
 const refusal = await data(path, { candidateId: busy.id }, 409);
 assert.equal(refusal.error.code, 'poll_candidate_unavailable');
 const afterRefusal = await state();
 for (const table of ['bookings', 'booking_guests', 'booking_links', 'meeting_polls', 'delivery_outbox']) {
   assert.deepEqual(afterRefusal[table], beforeRefusal[table], `the conflicting candidate changes no ${table}`);
 }
 await data('/wire/event', { id: busyEventId, remove: true });
 // An ordinary booking can rely on calendar-only confirmation. A poll's shared event has no manage link.
 const correspondencePath = `/api/app/event-types/${event.id}/correspondence`;
 const correspondence = await data(correspondencePath);
 await data(correspondencePath, { ...correspondence, inviteeConfirmationEnabled: false }, 200, 'PUT');
 const confirmation = { candidateId: winner.id };
 const attempts = await Promise.all([call(path, confirmation, [200, 201]), call(path, confirmation, [200, 201])]);
 assert.deepEqual(attempts.map(response => response.status).sort(), [200, 201]);
 const [first, second] = await Promise.all(attempts.map(response => response.json()));
 assert.deepEqual(first, second);
 const { bookingId } = first;
 assert.deepEqual(await data(path, confirmation), first, 'a later retry also returns the original booking');
 await call(path, { candidateId: busy.id }, 409);
 const booked = await data(`/api/app/bookings/${bookingId}`);
 assert.equal(booked.state, 'confirmed');
 assert.equal(booked.occurrence.startAt, winner.startAt);
 assert.equal(booked.occurrence.endAt, winner.endAt);
 const completed = await data(`/api/app/polls/${created.id}`);
 assert.equal(completed.state, 'closed');
 assert.equal(completed.bookingId, bookingId);
 assert.equal(completed.bookedCandidateId, winner.id);
 for (const link of links) {
   await call(`/api/public/polls/${created.id}/votes`, { token: link.token, votes: host.candidates.map(c => ({ candidateId: c.id, choice: 'yes' })) }, 404);
 }
 const released = await data(`${base}/availability?week=${future}`);
 assert.ok(released.slots.some(s => s.startAt === busy.startAt), 'losing hold releases before delivery');
 assert.ok(!released.slots.some(s => s.startAt === winner.startAt), 'the booking still occupies the winner');
 assert.ok(otherPoll.candidates.every(candidate => !released.slots.some(slot => slot.startAt === candidate.startAt)), 'the other poll keeps its holds');
 await data(`/api/app/polls/${other.id}/close`, {});
 const manuallyReleased = await data(`${base}/availability?week=${future}`);
 assert.ok(otherPoll.candidates.every(candidate => manuallyReleased.slots.some(slot => slot.startAt === candidate.startAt)), 'closing a poll without booking releases all its holds');
 assert.equal((await data(`/api/app/polls/${other.id}`)).bookingId, null);

 await deliver(); await deliver();
 const delivered = await state();
 assert.equal(delivered.bookings.filter(row => row.event_type_id === event.id).length, 1);
 assert.equal(delivered.booking_history.filter(row => row.booking_id === bookingId && row.actor_type === 'operator' && row.action === 'created').length, 1);
 const events = delivered.wire_events.map(row => JSON.parse(row.payload))
   .filter(row => row.extendedProperties?.private['dial-booking-id'] === bookingId);
 assert.equal(events.length, 1, 'the destination receives one calendar event');
 assert.deepEqual(events[0].attendees.map(row => row.email).sort(), people.map(person => person.email).sort());
 assert.equal(events[0].guestsCanSeeOtherGuests, false);
 assert.ok(!events[0].description.includes('/manage/'));
 const bookingNotices = bookingMail(delivered, bookingId);
 for (const [index, person] of people.entries()) {
   const notices = bookingNotices.filter(row => recipient(row).includes(person.email));
   assert.equal(notices.length, 1, 'each participant gets one booking email');
   assert.deepEqual(recipient(notices[0]), [person.email]);
   assert.equal(textBody(notices[0]).includes('/manage/'), index === 0, 'only the first participant gets the private manage link');
 }
 const fullRoster = Array.from({ length: 50 }, (_, index) => ({
   name: `Planning attendee ${index + 1}`, email: `synthetic-dial-poll-attendee-${index + 1}@example.test`,
 }));
 const full = await data('/api/app/polls', pollInput(event, slots.slice(8), fullRoster), 201);
 const fullPoll = await data(`/api/app/polls/${full.id}`);
 await data('/__fixtures/poll-reminders', { action: 'expire', id: full.id, now: new Date(Date.now() - 60_000).toISOString() });
 const fullBooking = await data(`/api/app/polls/${full.id}/book`, { candidateId: fullPoll.candidates[0].id }, 201);
 const fullState = await state();
 assert.equal(fullState.booking_guests.filter(row => row.booking_id === fullBooking.bookingId).length, 49);
 const queued = fullState.delivery_outbox.filter(row => row.booking_id === fullBooking.bookingId && row.kind === 'mail_send')
   .map(row => JSON.parse(row.payload_json)).filter(payload => payload.recipientRole === 'invitee');
 assert.deepEqual(queued.map(payload => payload.to).sort(), fullRoster.map(person => person.email).sort(),
   'an unheld poll with ended voting can still queue all 50 participant invitations');
 const deletion = await call(`/api/app/bookings/${bookingId}`, undefined, [202, 409], 'DELETE');
 assert.equal(deletion.status, 202, 'the native erasure graph can clear the poll association');
 const erased = await data(`/api/app/polls/${created.id}`);
 assert.equal(erased.bookingId, null);
 assert.equal(erased.bookedCandidateId, winner.id);
 assert.equal(erased.state, 'closed');
 await call(path, confirmation, 409);
 checks.push('POLL-001 private rotating votes, optional counts, fresh refusal of a newly busy candidate, atomic held-time conversion and release, one booking and one calendar invite and confirmation per participant on concurrent replay.');
}

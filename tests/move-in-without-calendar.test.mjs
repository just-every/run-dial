import assert from 'node:assert/strict';
import { contract } from './contract.mjs';
import { saved } from './move-in/runtime.mjs';
import { bookingRuntime } from './move-in/booking-runtime.mjs';

contract('BOOK-009', '[DATA-002] a host without a connected calendar moves a moved-in booking, and so does its invitee', async () => {
  const rt = await bookingRuntime();
  try {
    const rows = async (table, id) => (await rt.db.prepare(`SELECT * FROM ${table} WHERE booking_id = ?`).bind(id).all()).results;
    const files = await saved('solo'), preview = await rt.upload('preview', files);
    let imported = await rt.upload('apply', files, { fingerprint: preview.report.fingerprint, acknowledged: true });
    for (let n = 0; imported.job.state !== 'completed' && n < 60; n++) imported = await rt.data(`/api/app/move-in/jobs/${imported.job.id}/resume`, {});
    assert.equal(imported.job.state, 'completed');
    // The mail sender works; no Google Calendar is connected.
    await rt.data('/__fixtures/setup', {});
    await rt.db.prepare('DELETE FROM calendar_connections').run();
    const booking = (await rt.data('/api/app/bookings')).find(row => row.locationType === 'in_person');
    const event = await rt.data(`/api/app/event-types/${booking.eventTypeId}`);
    await rt.data(`/api/app/event-types/${event.id}/availability`, { windows: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })) }, 200, 'PUT');
    await rt.data(`/api/app/event-types/${event.id}/publish`, {});
    const week = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const { slots } = await rt.data(`/api/public/book/dial-host/${event.slug}/availability?week=${week}`);

    const moved = await rt.data(`/api/app/bookings/${booking.id}/reschedule`, { startAt: slots[0].startAt, inviteeTimezone: 'America/New_York', reason: 'As you asked', overridePublishedAvailability: false });
    assert.equal(moved.occurrence.startAt, slots[0].startAt);
    assert.equal(moved.calendarState, 'not_required');
    const queued = await rows('delivery_outbox', booking.id);
    assert.equal(queued.some(row => row.kind.startsWith('calendar_')), false, 'no calendar entry is promised');
    const mail = queued.filter(row => row.kind === 'mail_send').map(row => JSON.parse(row.payload_json)).find(row => row.recipientRole === 'invitee');
    const manage = `/api/public/manage/${new URL(mail.manageUrl).pathname.split('/').at(-1)}`;
    const nonce = await rt.data(`${manage}/reschedule/selection`, { startAt: slots[2].startAt, inviteeTimezone: 'America/New_York' }, 201);
    await rt.data(`${manage}/reschedule`, { nonce: nonce.nonce, startAt: slots[2].startAt, inviteeTimezone: 'America/New_York' });
    assert.equal((await rt.data(manage)).occurrence.startAt, slots[2].startAt);

    // The invitee's own link, handed out before any move, works too.
    const other = (await rt.data('/api/app/bookings')).find(row => row.id !== booking.id && row.eventTypeId === event.id);
    const rotated = await rt.data(`/api/app/bookings/${other.id}/manage-link/rotate`, {});
    const own = `/api/public/manage/${new URL(rotated.manageUrl).pathname.split('/').at(-1)}`;
    const second = await rt.data(`${own}/reschedule/selection`, { startAt: slots[4].startAt, inviteeTimezone: 'America/New_York' }, 201);
    await rt.data(`${own}/reschedule`, { nonce: second.nonce, startAt: slots[4].startAt, inviteeTimezone: 'America/New_York' });
    assert.equal((await rt.data(own)).occurrence.startAt, slots[4].startAt);
  } finally { await rt.close(); }
});

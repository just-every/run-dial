import assert from 'node:assert/strict';
import {eventInput, profile} from './native-owner.mjs';

// LINK-003, EVENT-009, NOTIFY-004, REPORT-001. Only the invitee uses the manage capability.
export async function bookingJourney({request, origin, cookie, tool}) {
  const post = async (path, input, method = 'POST') => {
    const headers = {Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.240'};
    if (path.startsWith('/api/app/')) headers.Cookie = cookie;
    const response = await request(origin + path, {method, headers, body: JSON.stringify(input)});
    assert.ok(response.ok, `Booking journey HTTP ${response.status}`);
    return response.json();
  };
  const read = async (name, args) => {
    const {result} = await tool(name, args);
    assert.ok(result?.structuredContent, name);
    assert.ok(!JSON.stringify(result.structuredContent).includes('/manage/'));
    return result.structuredContent;
  };
  const event = await post('/api/app/event-types', eventInput('sales-consultation'));
  await post(`/api/app/event-types/${event.id}/guests`, {guestLimit: 1}, 'PUT');
  await post(`/api/app/event-types/${event.id}/publish`, {});
  const base = `/api/public/book/${profile.handle}/${event.slug}`;
  const day = new Date(Date.now() + 21 * 86400000);
  const slot = hour => ({startAt: new Date(day.setUTCHours(hour, 0, 0, 0)).toISOString(), inviteeTimezone: 'UTC'});
  const attribution = {source: 'deal-42', utm_campaign: 'winter'.padEnd(500, 'w'), utm_content: 'https://example.invalid/manage/private'};
  const input = {...slot(12), nonce: (await post(base + '/selection', slot(12))).nonce, attribution,
    name: 'Synthetic Buyer', email: 'buyer@example.invalid', guests: ['guest@example.invalid'], answers: {}};
  const {bookingReference: id, manageUrl} = await post(base + '/confirm', input);
  assert.equal((await post(base + '/confirm', input)).bookingReference, id);
  const manage = '/api/public' + new URL(manageUrl).pathname;
  const move = {...slot(14), nonce: (await post(manage + '/reschedule/selection', slot(14))).nonce};
  for (const [action, body] of [['reschedule', move], ['cancel', {}]]) {
    await post(manage + '/' + action, body);
    await post(manage + '/' + action, body);
  }
  const booking = await read('dial.bookings.read', {id});
  assert.equal(booking.state, 'cancelled');
  assert.equal(booking.attribution.utm_campaign, attribution.utm_campaign);
  assert.equal(booking.attribution.source, attribution.source);
  const {deliveries} = await read('dial.delivery.list', {id});
  const guests = booking.deliveries.filter(row => row.recipientRole === 'guest');
  assert.deepEqual(guests.map(row => row.noticeKind), ['confirmation', 'reschedule', 'cancellation']);
  const native = await request(origin + '/api/app/bookings/' + id, {headers: {Cookie: cookie, Origin: origin}});
  assert.equal(native.status, 200);
  const detail = await native.json();
  assert.deepEqual(detail.attribution, attribution);
  const notices = rows => rows.filter(row => row.recipientRole === 'guest').map(row => [row.id, row.occurrenceId, row.noticeKind]);
  assert.deepEqual(notices(detail.deliveries), notices(guests));
  const cancellation = deliveries.find(row => row.id === guests[2].id);
  assert.equal(cancellation.recipientRole, 'guest');
  assert.equal(cancellation.noticeKind, 'cancellation');
  assert.equal(cancellation.occurrenceId, booking.occurrence.id);
  assert.ok(!deliveries.some(row => row.kind === 'reminder' && row.state === 'pending'));
  const filter = {eventTypeId: event.id};
  const campaign = {...filter, utm_campaign: attribution.utm_campaign};
  // One read of a day answers for everyone what became of their mail, with no call per booking.
  const [listed] = (await read('dial.bookings.list', filter)).bookings;
  const states = rows => rows.filter(row => row.kind === 'mail_send').map(row => [row.id, row.recipientRole, row.noticeKind, row.state]).sort();
  assert.ok(states(listed.deliveries).some(([, role, notice]) => role === 'invitee' && notice === 'confirmation'));
  assert.deepEqual(states(listed.deliveries), states(deliveries));
  const report = await read('dial.reports.scheduling', filter);
  const filtered = await read('dial.reports.scheduling', campaign);
  assert.equal(filtered.utm_campaign, attribution.utm_campaign);
  const {bucket} = report.tiles.find(tile => tile.key === 'source').groups.flatMap(group => group.rows)
    .find(row => row.label === attribution.utm_campaign);
  assert.match(bucket, /^private-bucket:/);
  const members = args => read('dial.reports.drill_through', {...args, tile: 'source', bucket,
    fromDate: report.period.fromDate, throughDate: report.period.throughDate});
  for (const page of [await members(filter), await members(campaign), await read('dial.bookings.list', filter)]) {
    assert.deepEqual(page.bookings.map(item => [item.id, item.attribution]), [[id, booking.attribution]]);
  }
}

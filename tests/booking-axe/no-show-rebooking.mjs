import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { bootstrapTestOwner } from '../auth-client.mjs';
import { completeEmptyWorkspace } from './first-run-fixture.mjs';

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({ headless: true });
try {
  const owner = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const post = (path, data, status = 200) => owner.request.post(origin + path, {
    headers: { Origin: origin }, data, maxRedirects: 0,
  }).then(response => {
    assert.equal(response.status(), status, path);
    return response;
  });
  const session = await bootstrapTestOwner(origin);
  assert.equal(session.status, 303);
  const [name, value] = session.headers.get('set-cookie').split(';')[0].split('=');
  await owner.addCookies([{ name, value, url: origin, httpOnly: true }]);
  await completeEmptyWorkspace(owner, origin);
  const { eventId, publicUrl } = await (await post('/__fixtures/setup', {})).json();
  const event = await (await owner.request.get(origin + `/api/app/event-types/${eventId}`)).json();
  const page = await owner.newPage();
  await page.goto(origin + `/app/event-types/${eventId}/advanced`);
  const group = page.getByRole('button', { name: /^No-show rebooking/ });
  const setting = page.getByRole('checkbox', { name: 'Email the invitee when marked as a no-show', exact: true });
  await group.click();
  await expect(setting).toBeVisible();
  await expect(setting).not.toBeChecked();
  const saved = page.waitForResponse(response => response.request().method() === 'PUT'
    && response.url().endsWith('/no-show-rebooking'));
  await setting.check();
  assert.equal((await saved).status(), 200);
  await page.reload();
  await group.click();
  await expect(setting).toBeChecked();

  const week = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);
  const offers = await (await owner.request.get(origin + `/api/public${publicUrl}/availability?week=${week}`)).json();
  const email = 'dial-rebooking-browser@example.test';
  const booking = await (await post('/api/app/bookings', {
    idempotencyKey: crypto.randomUUID(), eventTypeId: eventId, startAt: offers.slots[0].startAt,
    inviteeTimezone: 'UTC', name: 'Dial rebooking invitee', email,
    answers: Object.fromEntries(event.questions.map(question => [question.key, 'Dial browser fixture'])),
  }, 201)).json();
  await post('/__fixtures/deliver', {});
  await post('/__fixtures/booking-ended', { id: booking.id }, 204);
  await page.goto(origin + `/app/bookings/${booking.id}`);
  await page.locator('details.dial-more > summary').click();
  await page.getByRole('button', { name: 'Mark no-show', exact: true }).click();
  await expect(page.getByText('Marked no-show.', { exact: true })).toBeVisible();
  await post('/__fixtures/deliver', {});
  const status = await (await owner.request.get(origin + '/__fixtures/status')).json();
  const messages = status.fixture_mail.map(row => JSON.parse(row.message_json))
    .filter(message => message.subject === 'Choose a new time for your booking');
  assert.deepEqual(messages.map(message => message.to), [email]);

  const invitee = await browser.newPage();
  await invitee.setContent(messages[0].html);
  await invitee.getByRole('link', { name: 'Choose a new time' }).click();
  assert.equal(invitee.url(), origin + publicUrl);
  await expect(invitee.getByRole('heading', { name: 'Choose a day and time.' })).toBeVisible();
} finally {
  await browser.close();
}

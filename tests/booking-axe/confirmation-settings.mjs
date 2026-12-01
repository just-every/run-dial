import assert from 'node:assert/strict';
import { invitationSettings, invitationBrowserJourney, correspondenceChange, openEmails } from './invitation-manage.mjs';
import { expect } from '@playwright/test';
import { auditor, trackPage } from './audit.mjs';
import { evidencePath } from '../../scripts/evidence-path.mjs';

/** NOTIFY-001: saved owner choice and the resulting delivery record at both widths. */
export async function confirmationSettingsJourney(browser, owner, origin, eventId, scans, errors) {
  const storageState = await owner.storageState();
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ storageState, viewport: { width, height: width === 1440 ? 1024 : 844 } });
    try {
      const page = await context.newPage(); trackPage(page, errors);
      await page.goto(origin + `/app/event-types/${eventId}/advanced`);
      await page.getByRole('button', { name: /^Emails and calendar invite/ }).click();
      const form = page.getByRole('form', { name: 'Invitation and email templates', exact: true });
      const checkbox = form.getByRole('checkbox', { name: /^Send Dial confirmation to invitees/ });
      await expect(checkbox).toBeEnabled();
      await invitationSettings(page, form, width);
      await correspondenceChange(page, () => checkbox.uncheck());
      await page.reload(); await openEmails(page);
      await expect(checkbox).not.toBeChecked();
      await expect(checkbox).toBeEnabled();
      await checkbox.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ caret: 'initial', path: evidencePath(`NOTIFY-001-settings-off-${width}.png`) });
      await auditor(page, width, scans)('NOTIFY-001-settings-off');

      const eventResponse = await owner.request.get(origin + `/api/app/event-types/${eventId}`);
      const event = await eventResponse.json();
      const date = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);
      const offers = await (await owner.request.get(origin + `/api/public/book/dial-host/intro/availability?week=${date}`)).json();
      const name = `Avery Chen ${width}`;
      const response = await owner.request.post(origin + '/api/app/bookings', {
        headers: { Origin: origin }, data: { idempotencyKey: crypto.randomUUID(), eventTypeId: eventId, startAt: offers.slots[0].startAt,
          inviteeTimezone: 'America/Los_Angeles', name, email: `avery-${width}@dial.test`,
          answers: Object.fromEntries(event.questions.map(question => [question.key, 'Plan a design consultation.'])), overrideNoticeAndHorizon: false },
      });
      assert.equal(response.status(), 201);
      const booking = await response.json();
      const deliveriesResponse = await owner.request.get(origin + `/api/app/bookings/${booking.id}/deliveries`);
      const deliveries = await deliveriesResponse.json();
      const invitee = deliveries.find(row => row.kind === 'mail_send' && row.recipient === `avery-${width}@dial.test`); assert.ok(invitee);
      // The native booking coordinator receives the mail before its calendar job.
      const delivered = await owner.request.post(origin + '/__fixtures/deliver', { data: { id: invitee.id } });
      assert.equal(delivered.status(), 200);
      await page.goto(origin + `/app/bookings/${booking.id}?query=${encodeURIComponent(name)}`);
      const row = page.locator(`[data-delivery-id="${invitee.id}"]`);
      await expect(row.getByText('Not sent · calendar invitation', { exact: true })).toBeVisible();
      await expect(row.getByText('Sent', { exact: true })).toHaveCount(0);
      await expect(row.getByRole('button', { name: 'Retry delivery', exact: true })).toHaveCount(0);
      await auditor(page, width, scans)('NOTIFY-001-suppressed');
      await page.getByRole('region', { name: 'Deliveries', exact: true }).screenshot({ caret: 'initial', path: evidencePath(`NOTIFY-001-deliveries-${width}.png`) });

      await invitationBrowserJourney(browser, owner, origin, booking, width, scans, errors);
      await page.reload();
      const history = page.getByRole('region', { name: 'Booking history', exact: true });
      await expect(history.getByText('Manage link replaced · System', { exact: true })).toBeVisible();
      await history.screenshot({ caret: "initial", path: evidencePath(`NOTIFY-009-audit-${width}.png`) });

      await page.goto(origin + `/app/event-types/${eventId}/advanced`);
      await openEmails(page);
      await expect(checkbox).toBeEnabled(); await correspondenceChange(page, () => checkbox.check());
      await page.reload(); await openEmails(page); await expect(checkbox).toBeEnabled(); await expect(checkbox).toBeChecked();
      await checkbox.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({ caret: 'initial', path: evidencePath(`NOTIFY-001-settings-on-${width}.png`) });

      const followUp = page.getByRole('form', { name: 'Post-meeting follow-up' });
      const enabled = followUp.getByRole('checkbox', { name: 'Email invitees after the meeting' });
      const delay = followUp.getByRole('spinbutton', { name: 'Minutes after the meeting ends' });
      const attendance = followUp.getByRole('checkbox', { name: 'Wait until the booking is marked attended' });
      const subject = followUp.getByRole('textbox', { name: 'Follow-up subject' });
      const message = followUp.getByRole('textbox', { name: 'Follow-up message' });
      const saveFollowUp = async () => {
        await followUp.getByRole('button', { name: 'Save follow-up' }).click();
        await expect(followUp.getByRole('status')).toHaveText('Follow-up settings saved.');
      };
      await expect(enabled).not.toBeChecked();
      await enabled.check();
      await delay.fill('90');
      await attendance.check();
      await subject.fill('Next steps');
      await message.fill('Thanks for meeting. Here are the next steps.');
      await saveFollowUp();
      await page.reload(); await openEmails(page);
      await expect(enabled).toBeChecked();
      await expect(delay).toHaveValue('90');
      await expect(attendance).toBeChecked();
      await expect(subject).toHaveValue('Next steps');
      await expect(message).toHaveValue('Thanks for meeting. Here are the next steps.');
      await auditor(page, width, scans)('FLOW-003-follow-up-settings');
      await enabled.uncheck();
      await saveFollowUp();
    } finally { await context.close(); }
  }
}

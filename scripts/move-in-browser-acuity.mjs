import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';

export async function acuityJourney({ page, context, origin, audit }) {
  assert.equal((await context.request.post(origin + '/__fixtures/import-empty')).status(), 200);
  assert.equal((await context.request.patch(origin + '/api/app/profile', { headers: { Origin: origin }, data: {
    handle: 'dial-host', name: 'Dial Host', title: 'Example', biography: 'Independent scheduling practice.',
    timezone: 'UTC', focusAreas: [], socialProof: [],
  } })).status(), 200);
  await page.goto(origin + '/app/settings#move-in');
  const card = page.locator('#move-in');
  await card.getByRole('link', { name: 'Acuity export guide' }).click();
  await expect(page.locator('#acuity-appointments-csv')).toHaveText('Acuity appointments CSV');
  await page.goBack();
  const input = card.getByLabel('Saved response files');
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    name: 'Acuity Appointments.csv',
    mimeType: 'text/csv',
    buffer: await readFile('tests/move-in/fixtures/acuity-appointments.csv'),
  });
  await card.getByRole('button', { name: 'Preview saved data' }).click();
  await expect(card.getByText(/Bookings: 6 read = 2 to import/u)).toBeVisible();
  await card.getByText('Preview intake answers', { exact: true }).click();
  await expect(card.getByText('A useful, accessible workspace', { exact: true })).toBeVisible();
  await expect(card.getByText('Bring "the revisions".', { exact: true })).toBeVisible();
  await expect(card.getByText('Certificate Code', { exact: true })).toBeVisible();
  await expect(card.getByText(/Intake answer for Pat Past stays in Acuity/u)).toBeVisible();
  await expect(card.getByText('Consultation', { exact: true }).first()).toBeVisible();
  await audit('acuity-preview');

  const apply = card.getByRole('button', { name: 'Apply reviewed import' });
  await expect(apply).toBeDisabled();
  await card.getByLabel('I acknowledge all listed losses, rejected overlaps and changed values.').check();
  await apply.click();
  const progress = card.getByText('Working on this bounded batch…');
  await expect(progress).toBeHidden();
  const resume = card.getByRole('button', { name: 'Continue import' });
  for (let attempt = 0; attempt < 20 && await resume.count(); attempt++) {
    await resume.click();
    await expect(progress).toBeHidden();
  }
  const undo = card.getByRole('button', { name: 'Undo import' });
  await expect(undo).toBeVisible();
  assert.equal((await (await context.request.get(origin + '/api/app/bookings')).json()).length, 2);

  page.once('dialog', dialog => dialog.accept());
  await undo.click();
  await expect(progress).toBeHidden();
  for (let attempt = 0; attempt < 20 && await resume.count(); attempt++) {
    await resume.click();
    await expect(progress).toBeHidden();
  }
  await expect(card.getByRole('status').filter({ hasText: 'undone:' })).toBeVisible();
  assert.deepEqual(await (await context.request.get(origin + '/api/app/bookings')).json(), []);
  assert.equal((await context.request.post(origin + '/__fixtures/import-empty')).status(), 200);
}

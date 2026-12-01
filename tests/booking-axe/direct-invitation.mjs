import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { invitationActionLinks } from "../booking-wire/direct-invitation-journey.mjs";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";
import { correspondenceChange, openEmails } from "./invitation-manage.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({ headless: true });
try {
  const owner = await browser.newContext();
  const headers = { Origin: origin };
  const setup = await owner.request.post(origin + "/auth/bootstrap", {
    headers, maxRedirects: 0,
    data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Morgan Bell", returnTo: "/setup" },
  });
  assert.equal(setup.status(), 303);
  await completeEmptyWorkspace(owner, origin);
  const fixture = await (await owner.request.post(origin + "/__fixtures/setup", { data: {} })).json();
  const eventId = fixture.eventId;
  const editor = await owner.newPage();
  await editor.goto(origin + `/app/event-types/${eventId}/advanced`);
  await openEmails(editor);
  const option = editor.getByRole("checkbox", { name: "Include direct Reschedule and Cancel links" });
  await expect(option).toBeEnabled();
  await expect(option).not.toBeChecked();
  await correspondenceChange(editor, () => option.check());
  await editor.reload();
  await openEmails(editor);
  await expect(option).toBeChecked();
  const preview = editor.getByRole("region", { name: "Template preview" });
  await expect(preview).toContainText("Reschedule: [Reschedule link]");
  await expect(preview).toContainText("Cancel: [Cancel link]");
  await expect(preview).not.toContainText("[Invitation manage link]");

  const event = await (await owner.request.get(origin + `/api/app/event-types/${eventId}`)).json();
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "UTC" });
  const base = origin + "/api/public/book/dial-host/intro";
  const week = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const available = await (await visitor.request.get(`${base}/availability?week=${week}`)).json();
  const input = { startAt: available.slots[0].startAt, inviteeTimezone: "UTC" };
  const selection = await visitor.request.post(`${base}/selection`, { headers, data: input });
  assert.equal(selection.status(), 201);
  const name = "Private Calendar Visitor", email = "calendar-action-browser@example.test", answer = "Private Calendar Browser Answer";
  const confirmed = await visitor.request.post(`${base}/confirm`, {
    headers, data: { ...input, nonce: (await selection.json()).nonce, name, email, answers: Object.fromEntries(event.questions.map(question => [question.key, answer])) },
  });
  assert.equal(confirmed.status(), 201);
  const receipt = await confirmed.json();
  async function downloadedLinks() {
    const file = await visitor.request.get(receipt.icsUrl);
    assert.equal(file.status(), 200);
    return invitationActionLinks(await file.text());
  }
  const oldLinks = await downloadedLinks();
  const page = await visitor.newPage();

  async function openStep(url, step) {
    const response = await page.goto(url.href);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()["referrer-policy"], "no-referrer");
    const html = await response.text();
    for (const secret of [name, email, answer, receipt.manageUrl]) assert.ok(!html.includes(secret), "the invitation document preserves private booking data");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
    await expect(main.getByText(`With ${receipt.host.name}`, { exact: true })).toBeVisible();
    await expect(main.getByText(step, { exact: true })).toBeVisible();
    return main;
  }
  const cancel = await openStep(oldLinks.cancel, "Cancel booking");
  await expect(cancel.getByRole("button", { name: "Confirm cancellation" })).toBeEnabled();
  await expect(cancel.getByText("Any fees or refunds follow the cancellation terms shown when the booking was made.", { exact: true })).toBeVisible();
  await expect(cancel.getByRole("heading", { name: "Choose a new day and time" })).toHaveCount(0);

  const crossAction = oldLinks.cancel.href.replace("/calendar/cancel/", "/calendar/reschedule/");
  assert.equal((await page.goto(crossAction)).status(), 404);

  const reschedule = await openStep(oldLinks.reschedule, "Reschedule booking");
  await expect(reschedule.getByRole("button", { name: "Confirm cancellation" })).toHaveCount(0);
  await expect(reschedule.getByRole("heading", { name: "Choose a new day and time" })).toBeVisible();
  await page.locator(".pb-slot-button:enabled").first().click();
  await reschedule.getByRole("button", { name: "Confirm reschedule" }).click();
  await expect(reschedule.getByText("Your booking has been rescheduled.", { exact: true })).toBeVisible();
  for (const url of Object.values(oldLinks)) {
    const response = await page.goto(url.href);
    assert.equal(response.status(), 410);
    await expect(page.getByRole("heading", { name: "This booking step is unavailable." })).toBeVisible();
    await expect(page.getByRole("heading", { name: event.title, exact: true })).toHaveCount(0);
  }

  const newLinks = await downloadedLinks();
  await openStep(newLinks.cancel, "Cancel booking");
  await page.getByRole("button", { name: "Confirm cancellation" }).click();
  await expect(page.getByText("Your booking has been cancelled.", { exact: true })).toBeVisible();
  assert.equal((await page.reload()).status(), 410);
  console.log("NOTIFY-009 Chromium editor and direct invitation steps passed.");
} finally {
  await browser.close();
}

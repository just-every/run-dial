import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({ headless: true });
try {
  const owner = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["clipboard-read", "clipboard-write"] });
  const bootstrap = await owner.request.post(origin + "/auth/bootstrap", {
    data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Booking host owner", returnTo: "/setup" },
    headers: { Origin: origin }, maxRedirects: 0,
  });
  assert.equal(bootstrap.status(), 303);
  await completeEmptyWorkspace(owner, origin);

  const page = await owner.newPage();
  await page.goto(origin + "/app/settings");
  await page.getByRole("button", { name: "Add booking host" }).click();
  const form = page.getByRole("group", { name: "New booking host" });
  await form.getByLabel("Name", { exact: true }).fill("West Coast Advisor");
  await form.getByLabel("Booking handle").fill("west-advisor");
  await form.getByLabel("Title", { exact: true }).fill("Advisor");
  await form.getByLabel("Biography").fill("Available for west coast consultations.");
  await form.getByRole("combobox", { name: "Host timezone" }).fill("America/Los_Angeles");
  await form.getByRole("option", { name: /America\/Los_Angeles/ }).click();
  const monday = form.getByRole("group", { name: "Monday", exact: true });
  await monday.getByRole("button", { name: "Remove hours" }).click();
  await form.getByRole("button", { name: "Save host" }).click();
  await expect(page.getByRole("status").filter({ hasText: "West Coast Advisor’s host profile and hours were saved." })).toBeVisible();

  await page.goto(origin + "/app/event-types/new");
  await page.getByLabel("Booking host").selectOption({ label: "West Coast Advisor · America/Los_Angeles" });
  await page.getByLabel("Event name").fill("Intro with West Coast Advisor");
  await page.getByLabel("Description", { exact: true }).fill("A calendar-free introduction.");
  await page.getByLabel("Private link, number, or address").fill("https://meet.example.test/consult");
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/api/app/event-types" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  const response = await created;
  assert.equal(response.status(), 201);
  const event = await response.json();
  assert.deepEqual(event.availability.map(window => window.weekday), [2, 3, 4, 5]);
  await page.goto(origin + `/app/event-types/${event.id}`);
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await page.getByRole("button", { name: "Publish event", exact: true }).click();
  const profilePath = "/book/west-advisor", eventPath = `${profilePath}/${event.slug}`;
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Booking link copied." })).toBeVisible();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), origin + eventPath);

  const guest = await browser.newPage();
  assert.equal((await guest.goto(origin + profilePath)).status(), 200);
  await expect(guest.getByRole("heading", { name: "West Coast Advisor", exact: true })).toBeVisible();
  await guest.getByRole("link", { name: "View session" }).click();
  await guest.waitForURL(origin + eventPath);
  await expect(guest.getByRole("heading", { name: event.title, exact: true })).toBeVisible();
  assert.equal((await guest.goto(origin + `/book/axe-host/${event.slug}`)).status(), 404);
  console.log("Independent booking host authoring and public pages passed at mobile width.");
} finally {
  await browser.close();
}

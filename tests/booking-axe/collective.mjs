import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { unstable_readConfig } from "wrangler";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const headers = { Origin: origin };
const setupToken = unstable_readConfig({ config: process.env.DIAL_WRANGLER_CONFIG_PATH }).vars.SETUP_TOKEN;
assert.equal(typeof setupToken, "string");
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
try {
  const owner = await browser.newContext();
  const boot = await owner.request.post(origin + "/auth/bootstrap", { headers, data: {
    token: setupToken, displayName: "Synthetic Owner", returnTo: "/setup",
  }, maxRedirects: 0 });
  assert.equal(boot.status(), 303);
  await completeEmptyWorkspace(owner, origin);
  const draft = await owner.request.post(origin + "/api/app/event-types", { headers, data: {
    slug: "collective-demo", title: "Collective demo", description: "Book time with both hosts.",
    durationMinutes: 30, durationOptionsMinutes: [30, 60], color: "#176b5a", locationType: "fixed_link",
    locationLabel: "Meeting room", locationValue: "https://meeting.example.test/collective", listed: true,
    alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90,
    beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [],
    availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
  } });
  assert.equal(draft.status(), 201);
  const page = await owner.newPage();
  const document = await owner.request.get(origin + "/app/teams");
  assert.equal(document.status(), 200);
  assert.match(await document.text(), /Publish free collective events/u);
  await page.goto(origin + "/app/teams");
  await expect(page.getByRole("heading", { name: "Teams", exact: true })).toBeVisible();
  await page.getByLabel("Team name").fill("Design team");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByText("Team created.")).toBeVisible();
  for (const [name, zone] of [["Pacific host", "America/Los_Angeles"], ["Eastern host", "America/New_York"]]) {
    await page.getByLabel("Host name").fill(name);
    await page.getByLabel("Time zone").fill(zone);
    await page.getByRole("button", { name: "Add host", exact: true }).click();
    await expect(page.getByRole("button", { name: `Edit ${name}` })).toBeVisible();
  }
  await expect(page.getByRole("group", { name: "Set up a collective event" })).toBeVisible();
  await page.getByLabel("Team", { exact: true }).selectOption({ label: "Design team" });
  await page.getByLabel("Event draft").selectOption({ label: "Collective demo" });
  await page.getByLabel(/Pacific host/).selectOption("required");
  await page.getByLabel(/Eastern host/).selectOption("optional");
  await page.getByLabel("Minimum optional hosts").fill("1");
  await page.getByRole("button", { name: "Save host assignment" }).click();
  await expect(page.getByText("Host assignment saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open booking page" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 860 });
  assert.ok(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= 391));
  const booking = new URL(await page.getByRole("link", { name: "Open booking page" }).getAttribute("href"), origin);
  const invitee = await browser.newContext();
  const publicPage = await invitee.newPage();
  assert.equal((await publicPage.goto(booking.href)).status(), 200);
  await expect(publicPage.getByRole("heading", { name: "Collective demo" })).toBeVisible();
  console.log("Owner created a team and multiple zoned hosts, assigned required and optional hosts, and published a sessionless booking page.");
} finally {
  await browser.close();
}

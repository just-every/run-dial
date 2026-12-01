import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { auditor } from "./audit.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({ headless: true });
const owner = await browser.newContext();
const requestHeaders = { Origin: origin };
const scans = [];

try {
  const bootstrap = await owner.request.post(origin + "/auth/bootstrap", {
    headers: requestHeaders,
    data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Booking owner", returnTo: "/app" },
    maxRedirects: 0,
  });
  assert.equal(bootstrap.status(), 303);
  assert.equal((await owner.request.post(origin + "/__fixtures/setup")).status(), 200);
  assert.equal((await owner.request.delete(origin + "/api/app/calendar/connection", { headers: requestHeaders })).status(), 204);

  for (const width of [1440, 390]) {
    const slug = `weekly-${width}`;
    const created = await owner.request.post(origin + "/api/app/event-types", { headers: requestHeaders, data: {
      slug, title: "Weekly consultation", description: "Synthetic weekly consultation", durationMinutes: 30,
      color: "#176b5a", locationType: "in_person", locationLabel: "Office", locationValue: "Meeting room",
      listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 720,
      bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null,
      questions: [], availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: width === 1440 ? 540 : 780, endMinute: width === 1440 ? 660 : 900 })),
    } });
    assert.equal(created.status(), 201);
    const { id } = await created.json();
    const lockedTimezone = width === 390 ? "America/New_York" : undefined;
    if (lockedTimezone) {
      const policy = await owner.request.put(origin + `/api/app/event-types/${id}/booking-policy`, {
        headers: requestHeaders,
        data: { lockedTimezone, rescheduleCutoffMinutes: null, cancellationCutoffMinutes: null, maxInviteeReschedules: null },
      });
      assert.equal(policy.status(), 200);
    }
    assert.equal((await owner.request.post(origin + `/api/app/event-types/${id}/publish`, { headers: requestHeaders })).status(), 200);

    const client = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: "Australia/Brisbane" });
    try {
      const page = await client.newPage();
      const audit = auditor(page, width, scans);
      const api = origin + `/api/public/book/dial-host/${slug}`;
      await page.goto(origin + `/book/dial-host/${slug}?utm_source=weekly-browser`);
      const slot = page.locator(".pb-slot-button").first();
      await expect(slot).toBeEnabled({ timeout: 15000 });
      const startAt = await slot.getAttribute("data-start-at");
      assert.ok(startAt);
      const inviteeTimezone = "Australia/Brisbane";
      const preview = await client.request.get(api + "/recurring-preview", { params: { startAt, inviteeTimezone, count: "6" } });
      assert.equal(preview.status(), 200);
      const blocked = (await preview.json()).occurrences[2].proposed.startAt;
      const selection = await client.request.post(api + "/selection", { data: { startAt: blocked, inviteeTimezone } });
      assert.equal(selection.status(), 201);
      const blocker = await client.request.post(api + "/confirm", { data: {
        nonce: (await selection.json()).nonce, startAt: blocked, inviteeTimezone,
        name: "Blocking booking", email: `weekly-blocker-${width}@example.test`, answers: {},
      } });
      assert.equal(blocker.status(), 201);

      const pickedSlot = page.locator(`.pb-slot-button[data-start-at="${startAt}"]`);
      const issued = page.waitForResponse(response =>
        response.url() === api + "/selection" && response.request().method() === "POST");
      await pickedSlot.click();
      assert.equal((await issued).status(), 201, `Selection issued at width ${width}`);
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/book/dial-host/${slug}/details`);
      const repeat = page.getByRole("checkbox", { name: "Repeat weekly" });
      await expect(repeat).toBeEnabled();
      await repeat.check();
      await page.getByRole("button", { name: "Check weekly times" }).click();
      const alternate = page.getByLabel("Alternate for week 3");
      await expect(alternate).toBeEnabled();
      if (lockedTimezone) {
        await expect(page.getByRole("list", { name: "Weekly times" }).getByRole("listitem").first()).toContainText(lockedTimezone);
        await expect(page.getByRole("list", { name: "Weekly times" }).getByRole("listitem").first()).toContainText("Your browser time:");
      }
      const chosen = await alternate.locator("option").nth(1).getAttribute("value");
      assert.ok(chosen && chosen !== blocked);
      await alternate.selectOption(chosen);
      const firstWeek = page.getByRole("list", { name: "Weekly times" }).getByRole("listitem").first();
      await expect(firstWeek).toContainText(/[AP]M/u);
      await page.getByLabel("Time format", { exact: true }).selectOption("24");
      await expect(firstWeek).toContainText(/\d{2}:\d{2}/u);
      await expect(firstWeek).not.toContainText(/[AP]M/u);
      await expect(alternate).toHaveValue(chosen);
      const visitorEmail = `weekly-visitor-${width}@example.test`;
      await page.getByRole("textbox", { name: "Name", exact: true }).fill("Weekly visitor");
      await page.getByRole("textbox", { name: "Email", exact: true }).fill(visitorEmail);
      await audit("weekly-choices");
      await page.getByRole("button", { name: "Confirm weekly series" }).click();
      await expect(page.getByRole("heading", { name: "Weekly series", exact: true })).toBeVisible({ timeout: 15000 });
      await expect(page.getByText("6 of 6 occurrences confirmed.")).toBeVisible();
      const visits = await owner.request.get(origin + "/api/app/bookings", { params: { query: visitorEmail } });
      assert.equal(visits.status(), 200);
      const bookings = await visits.json();
      assert.equal(bookings.length, 6);
      assert.ok(bookings.every(booking => booking.attribution.utm_source === "weekly-browser"));
      await page.getByRole("link", { name: "Manage weekly series" }).click();
      const series = page.getByRole("region", { name: "Weekly series" });
      await expect(series.getByRole("listitem")).toHaveCount(6);
      await expect(series.getByRole("listitem").first()).not.toContainText(/[AP]M/u);
      await audit("manage-weekly-series");
      await series.getByRole("button", { name: "Cancel only week 3" }).click();
      await series.getByRole("button", { name: "Confirm cancellation" }).click();
      await expect(series.getByRole("status")).toHaveText("Week 3 was cancelled.");
      await expect(series.getByRole("listitem").filter({ hasText: "Cancelled" })).toHaveCount(1);
      await series.getByRole("button", { name: "Cancel week 4 and following" }).click();
      await series.getByRole("button", { name: "Confirm cancellation" }).click();
      await expect(series.getByRole("status")).toHaveText("Week 4 and all following occurrences were cancelled.");
      await page.reload();
      await expect(series.getByRole("listitem").filter({ hasText: "Cancelled" })).toHaveCount(4);
    } finally { await client.close(); }
  }
  assert.equal(scans.length, 4);
  console.log("EVENT-010 desktop and mobile browser journeys passed with four axe scans.");
} finally {
  await owner.close();
  await browser.close();
}

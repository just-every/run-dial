import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { configuration, emittedFixture, origin } from "../mail-connection/fixture.mjs";

export async function customReminderBrowserJourney(context) {
  const fixture = await emittedFixture(context, {}, request => {
    const url = new URL(request.url);
    assert.equal(url.hostname, "api.sendgrid.com");
    if (url.pathname === "/v3/whitelabel/domains") return Response.json([]);
    if (url.pathname === "/v3/verified_senders") return Response.json({ results: [{ from_email: configuration.MAIL_FROM, verified: true }] });
    assert.equal(url.pathname, "/v3/mail/send");
    return new Response(null, { status: 202 });
  });
  const profile = await fixture.fetch("/api/app/profile", {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Avery Host", handle: "avery", title: "Consultant", biography: "A scheduling workspace for consultations.",
      timezone: "UTC", focusAreas: [], socialProof: [],
    }),
  });
  assert.equal(profile.status, 200);
  const created = await fixture.request("/api/app/event-types", {
    slug: "consultation", title: "Consultation", description: "Discuss your next project.",
    durationMinutes: 30, color: "#176b5a", locationType: "phone", locationLabel: "Phone", locationValue: "+1 202 555 0100",
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0,
    bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [],
    availability: [{ weekday: 1, startMinute: 540, endMinute: 1020 }],
  });
  assert.equal(created.status, 201);
  const event = await created.json();
  assert.equal((await fixture.request(`/api/app/event-types/${event.id}/publish`, {})).status, 200);
  const setup = await (await fixture.request("/api/app/host-setup")).json();
  const copied = await fixture.fetch(`/api/app/event-types/${event.id}/copy-report`, {
    method: "POST", headers: { "content-type": "application/json", "X-Dial-Copy-Report": "1" },
    body: JSON.stringify({ url: setup.links[0].url }),
  });
  assert.equal(copied.status, 200);
  assert.equal((await fixture.request("/api/app/host-setup/complete", {})).status, 200);

  const browser = await chromium.launch();
  const owner = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await owner.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const response = await fixture.fetch(url.pathname + url.search, {
        method: request.method(), headers: request.headers(), body: request.postDataBuffer() ?? undefined,
      });
      const headers = Object.fromEntries(response.headers);
      for (const name of ["content-encoding", "content-length", "transfer-encoding"]) delete headers[name];
      await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    });
    const page = await owner.newPage();
    const openEditor = () => page.getByRole("button", { name: /^Custom invitee reminder/ }).click();
    await page.goto(origin + `/app/event-types/${event.id}`);
    await page.getByRole("link", { name: /^Advanced settings/ }).click();
    await openEditor();
    const form = page.getByRole("form", { name: "Custom invitee reminder" });
    const toggle = form.getByRole("checkbox", { name: "Send a custom reminder to the invitee" });
    const offset = form.getByRole("spinbutton", { name: "Minutes before the meeting" });
    await toggle.check();
    await offset.fill("25");
    await form.getByRole("textbox", { name: "Subject" }).fill("Time for {event name}");
    await form.getByRole("textbox", { name: "Message" }).fill("See you soon, {invitee first name}.");
    await form.getByRole("button", { name: "Preview email" }).click();
    const preview = page.getByRole("region", { name: "Reminder email preview" });
    await expect(preview).toContainText("Preview with example details");
    await expect(preview).toContainText(`Time for ${event.title}`);
    await expect(preview).toContainText("See you soon, Taylor.");
    await form.getByRole("button", { name: "Save reminder" }).click();
    await expect(form.getByRole("status")).toHaveText("Reminder saved");
    await page.reload();
    await openEditor();
    await expect(toggle).toBeChecked();
    await expect(offset).toHaveValue("25");

    const week = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
    const { slots } = await (await fixture.request(`/api/public/book/avery/${event.slug}/availability?week=${week}`)).json();
    const booking = await fixture.request("/api/app/bookings", {
      idempotencyKey: crypto.randomUUID(), eventTypeId: event.id, startAt: slots[0].startAt,
      inviteeTimezone: "UTC", name: "Avery Guest", email: "reminder-browser@example.test", answers: {},
      overrideNoticeAndHorizon: false,
    });
    assert.equal(booking.status, 201);
    const deliveries = page.getByRole("region", { name: "Custom reminder deliveries" });
    await deliveries.getByRole("button", { name: "Refresh delivery status" }).click();
    await expect(deliveries.getByText("Scheduled", { exact: true })).toBeVisible();
    await form.getByRole("button", { name: "Preview email" }).click();
    await expect(preview).toContainText("Preview from the latest booking");
    await expect(preview).toContainText("See you soon, Avery.");
    assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth), 390);
  } finally {
    await owner.close();
    await browser.close();
  }
}

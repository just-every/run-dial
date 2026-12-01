import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { confirmAuthLink, readTestMail } from "../auth-client.mjs";
import { completeEmptyWorkspace } from "../booking-axe/first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN ?? "http://127.0.0.1:15752";
const headers = { Origin: origin };
const reportPath = "/api/app/reports/round-robin";
const browser = await chromium.launch({ headless: true });
try {
  const owner = await browser.newContext();
  const request = async (path, data, expected = data === undefined ? 200 : 201) => {
    const response = await owner.request.fetch(origin + path, { method: data === undefined ? "GET" : "POST", headers, data });
    assert.equal(response.status(), expected, path);
    return response.json();
  };
  assert.equal((await owner.request.post(origin + "/auth/bootstrap", {
    headers, data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Report owner", returnTo: "/setup" }, maxRedirects: 0,
  })).status(), 303);
  await completeEmptyWorkspace(owner, origin);
  const { eventId } = await request("/__fixtures/setup", {}, 200);
  const event = await request(`/api/app/event-types/${eventId}`);
  const profile = await request("/api/app/profile");
  const email = "browser-fairness-admin@dial.test";
  const { operator } = await request("/api/app/api-administrators", { email });
  const authMail = (await readTestMail(origin)).find(message => (Array.isArray(message.to) ? message.to : [message.to]).includes(email));
  const link = authMail?.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0];
  assert.ok(link, "native admin invitation was captured at the synthetic mail edge");
  const signed = await confirmAuthLink(link);
  assert.equal(signed.status, 303);
  const detached = await request("/api/app/api-hosts", { operatorId: operator.id });
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const cookieSeparator = cookie.indexOf("=");
  const admin = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await admin.addCookies([{ url: origin, name: cookie.slice(0, cookieSeparator), value: cookie.slice(cookieSeparator + 1) }]);

  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const available = await request(`/api/public/book/dial-host/intro/availability?week=${day}`);
  const booking = await request("/api/app/bookings", {
    idempotencyKey: randomUUID(), eventTypeId: event.id, startAt: available.slots[0].startAt,
    inviteeTimezone: "UTC", name: "Fairness guest", email: "fairness-guest@dial.test",
    answers: Object.fromEntries(event.questions.map(question => [question.key, "Round-robin fairness browser journey"])),
  });

  const ownerPage = await owner.newPage();
  await ownerPage.goto(origin + "/app/bookings?view=report");
  await ownerPage.getByRole("link", { name: "Round-robin fairness" }).click();
  await expect(ownerPage.getByRole("heading", { name: "No reporting pools yet" })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Add reporting pool" }).click();
  await ownerPage.getByLabel("Event type").selectOption(event.id);
  await ownerPage.getByRole("checkbox", { name: profile.name, exact: true }).check();
  await ownerPage.getByRole("checkbox", { name: detached.name, exact: true }).check();
  await ownerPage.getByRole("spinbutton", { name: `Weight for ${detached.name}` }).fill("3");
  await ownerPage.getByRole("button", { name: "Create pool" }).click();
  await expect(ownerPage.getByRole("heading", { name: "Assignment distribution" })).toBeVisible();
  await ownerPage.getByText("Record an assignment", { exact: true }).click();
  await ownerPage.getByLabel("Booking ID").fill(booking.id);
  await ownerPage.getByLabel("Assigned host").selectOption(profile.id);
  await ownerPage.getByRole("button", { name: "Record assignment", exact: true }).click();
  await expect(ownerPage.getByRole("button", { name: `View 1 counted bookings for ${profile.name}` })).toBeVisible();

  const adminPage = await admin.newPage();
  assert.equal((await adminPage.goto(origin + "/app/round-robin")).status(), 200);
  await adminPage.getByLabel("Period").selectOption("7");
  const hostRow = adminPage.getByRole("row").filter({ hasText: detached.name });
  await expect(hostRow.getByRole("cell")).toHaveText(["0", "75%", "0.75", "0.75"]);
  await adminPage.getByRole("button", { name: `View 1 counted bookings for ${profile.name}` }).click();
  await adminPage.getByRole("link", { name: "Fairness guest" }).click();
  await expect(adminPage.getByRole("heading", { name: "Fairness guest" })).toBeVisible();
  await adminPage.getByRole("link", { name: "Back to fairness report" }).click();
  await expect(adminPage.getByLabel("Period")).toHaveValue("7");
  await adminPage.getByRole("button", { name: "Reset balancing window" }).click();
  await expect(adminPage.getByRole("button", { name: "Keep window" })).toBeFocused();
  await adminPage.getByRole("button", { name: "Confirm reset" }).click();
  await expect(adminPage.getByText("Balancing window reset. Booking history was preserved.")).toBeVisible();
  await expect(hostRow.getByRole("cell")).toHaveText(["0", "75%", "0", "0"]);
  assert.equal((await request("/api/app/audit/round-robin")).entries[0].actorId, operator.id);
  assert.equal((await request(`/api/app/bookings/${booking.id}`)).inviteeName, "Fairness guest");
  assert.equal((await request(reportPath)).pools.length, 1);
  console.log("Round-robin fairness browser journey passed for owner and admin.");
} finally {
  await browser.close();
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { confirmAuthLink, readTestMail } from "../auth-client.mjs";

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
  const { eventId } = await request("/__fixtures/setup", {}, 200);
  const event = await request(`/api/app/event-types/${eventId}`);
  const profile = await request("/api/app/profile");
  const email = "browser-fairness-admin@dial.test";
  const { operator } = await request("/api/app/api-administrators", { email });
  const signInAdmin = async () => {
    const authMail = (await readTestMail(origin)).find(message => (Array.isArray(message.to) ? message.to : [message.to]).includes(email));
    const link = authMail?.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0];
    assert.ok(link, "native admin mail was captured at the synthetic mail edge");
    const signed = await confirmAuthLink(link);
    assert.equal(signed.status, 303);
    return signed;
  };
  const invitation = await signInAdmin();
  const adminHeaders = { ...headers, cookie: invitation.headers.get("set-cookie").split(";")[0] };
  const beforeSetup = await owner.request.get(origin + "/app/round-robin", { headers: adminHeaders, maxRedirects: 0 });
  assert.equal(beforeSetup.status(), 302);
  assert.equal(beforeSetup.headers().location, "/setup");
  const copy = await owner.request.post(origin + `/api/app/event-types/${eventId}/copy-report`, {
    headers: { ...headers, "X-Dial-Copy-Report": "1" }, data: { url: `${origin}/book/${profile.handle}/${event.slug}` },
  });
  assert.equal(copy.status(), 200);
  assert.equal((await request("/api/app/host-setup/complete", {}, 200)).kind, "completed");
  const entry = await owner.request.get(origin + invitation.headers.get("location"), { headers: adminHeaders, maxRedirects: 0 });
  assert.equal(entry.headers().location, "/app/round-robin", "an admin accepting an ordinary invitation reaches the report");
  const home = await owner.request.get(origin, { headers: adminHeaders, maxRedirects: 0 });
  assert.equal(home.headers().location, "/app/round-robin");
  const admin = await browser.newContext({ viewport: { width: 390, height: 844 } });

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
  await ownerPage.getByLabel("Workspace operator").selectOption(operator.id);
  await ownerPage.getByRole("button", { name: "Register host" }).click();
  await ownerPage.getByLabel("Event type").selectOption(event.id);
  await ownerPage.getByRole("checkbox", { name: profile.name, exact: true }).check();
  await ownerPage.getByRole("checkbox", { name: email, exact: true }).check();
  await ownerPage.getByRole("spinbutton", { name: `Weight for ${email}` }).fill("3");
  await ownerPage.getByRole("button", { name: "Create pool" }).click();
  await expect(ownerPage.getByRole("heading", { name: "Assignment distribution" })).toBeVisible();
  await ownerPage.getByText("Record an assignment", { exact: true }).click();
  await ownerPage.getByLabel("Booking ID").fill(booking.id);
  await ownerPage.getByLabel("Assigned host").selectOption(profile.id);
  await ownerPage.getByRole("button", { name: "Record assignment", exact: true }).click();
  await expect(ownerPage.getByRole("button", { name: `View 1 counted bookings for ${profile.name}` })).toBeVisible();

  const adminPage = await admin.newPage();
  await ownerPage.getByLabel("Period").selectOption("90");
  await expect(ownerPage).toHaveURL(/days=90/);
  const shared = new URL(ownerPage.url());
  assert.equal(shared.searchParams.get("pool"), (await request(reportPath)).pools[0].id);
  await adminPage.goto(shared.href);
  await expect(adminPage.getByRole("heading", { name: "Sign in with a magic link." })).toBeVisible();
  await expect(adminPage.locator('[data-signin-ready="true"]')).toBeVisible();
  await adminPage.getByLabel("Email address").fill(email);
  await adminPage.getByRole("button", { name: "Send magic link" }).click();
  await expect(adminPage.getByRole("status")).toContainText("Check your email");
  const signed = await signInAdmin();
  assert.equal(signed.headers.get("location"), shared.pathname + shared.search);
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const separator = cookie.indexOf("=");
  await admin.addCookies([{ url: origin, name: cookie.slice(0, separator), value: cookie.slice(separator + 1) }]);
  assert.equal((await adminPage.goto(origin + signed.headers.get("location"))).status(), 200);
  await expect(adminPage.getByLabel("Period")).toHaveValue("90");
  await adminPage.getByLabel("Period").selectOption("7");
  const hostRow = adminPage.getByRole("row").filter({ hasText: email });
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
  await adminPage.goto(origin + "/app/round-robin?pool=removed");
  await expect(adminPage.getByRole("alert")).toContainText("selected reporting pool is unavailable");
  await expect(adminPage.getByRole("button", { name: "Reset balancing window" })).toHaveCount(0);
  console.log("Round-robin fairness browser journey passed for owner and admin.");
} finally {
  await browser.close();
}

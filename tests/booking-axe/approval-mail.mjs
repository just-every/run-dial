import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const headers = { Origin: origin };
const operatorEmail = "operator@dial.test";
const invitee = { name: "Synthetic Mail Approval", email: "synthetic-mail-approval@example.test" };
const other = { name: "Synthetic Other Approval", email: "synthetic-other-approval@example.test" };
const browser = await chromium.launch();

async function json(response, expected = 200) {
  assert.equal(response.status(), expected, await response.text());
  return response.json();
}

try {
  const owner = await browser.newContext();
  const anonymous = await browser.newContext();
  const post = (path, data) => owner.request.post(origin + path, { headers, data });
  const boot = await owner.request.post(origin + "/auth/bootstrap", {
    headers, maxRedirects: 0, data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Synthetic Dial Owner", returnTo: "/setup" },
  });
  assert.equal(boot.status(), 303);
  await completeEmptyWorkspace(owner, origin);
  await json(await post("/__fixtures/setup", {}));
  const event = await json(await post("/api/app/event-types", {
    slug: "approval-from-mail", title: "Mail approval consultation", description: "Host review required.",
    durationMinutes: 30, color: "#176b5a", locationType: "fixed_link", locationLabel: "Meeting room",
    locationValue: "https://meet.example.test/mail-approval", listed: true, alternativeRequestsEnabled: false,
    slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90,
    beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [],
    availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 600, endMinute: 1200 })),
  }), 201);
  await json(await owner.request.put(`${origin}/api/app/event-types/${event.id}/approval`, { headers, data: { required: true, windowHours: 24 } }));
  await json(await post(`/api/app/event-types/${event.id}/publish`, {}));

  const publicPath = "/api/public/book/dial-host/" + event.slug;
  const week = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  for (const person of [other, invitee]) {
    const { slots } = await json(await anonymous.request.get(`${origin}${publicPath}/availability?week=${week}`));
    const selection = { startAt: slots[0].startAt, inviteeTimezone: "UTC" };
    const { nonce } = await json(await anonymous.request.post(origin + publicPath + "/selection", { headers, data: selection }), 201);
    await json(await anonymous.request.post(origin + publicPath + "/confirm", { headers, data: { ...selection, ...person, nonce, answers: {} } }), 202);
  }

  const status = async () => json(await owner.request.get(origin + "/__fixtures/status"));
  const mail = state => state.fixture_mail.map(row => JSON.parse(row.message_json));
  await json(await post("/__fixtures/deliver", {}));
  const requests = await json(await owner.request.get(origin + "/api/app/booking-approvals"));
  assert.equal(requests.length, 2);
  const target = requests.find(request => request.inviteeEmail === invitee.email);
  const pendingMail = mail(await status()).filter(message => message.subject === `Booking approval requested: ${event.title}`);
  const hostMail = pendingMail.find(message => message.to === operatorEmail && message.text.includes(invitee.email));
  assert.ok(hostMail, "the host received this request's email");
  const link = new URL(hostMail.text.match(/^View request: (\S+)$/m)?.[1]);
  assert.equal(link.origin, origin);
  assert.equal(link.searchParams.get("approval"), target.id);
  assert.ok(hostMail.html.includes(link.href));
  assert.ok(pendingMail.find(message => message.to === invitee.email).text.includes(`${origin}/manage/`));

  const destination = link.pathname + link.search;
  const detail = `/api/app/booking-approvals/${target.id}`;
  const rejected = await anonymous.request.get(origin + detail);
  assert.equal(rejected.status(), 401);
  assert.ok(!(await rejected.text()).includes(invitee.email));
  const redirect = await anonymous.request.get(link.href, { maxRedirects: 0 });
  assert.equal(redirect.status(), 302);
  assert.ok(!(await redirect.text()).includes(invitee.name));

  assert.equal((await status()).bookings.length, 0);

  const page = await anonymous.newPage();
  await page.goto(link.href);
  await expect(page).toHaveURL(url => url.pathname === "/signin" && url.searchParams.get("next") === destination);
  await expect(page.getByText(invitee.name, { exact: true })).toHaveCount(0);
  await expect(page.getByText(invitee.email, { exact: false })).toHaveCount(0);
  await expect(page.getByText(event.title, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve request" })).toHaveCount(0);
  await expect(page.locator('form[action="/auth/magic-link"] input[name="returnTo"]')).toHaveValue(destination);
  await expect(page.locator("main")).toHaveAttribute("data-signin-ready", "true");
  await page.getByLabel("Email address").fill(operatorEmail);
  await page.getByRole("button", { name: "Send magic link" }).click();
  await expect(page.getByRole("status")).toContainText("Check your email for a sign-in link");

  const signInLinks = async () => (await json(await owner.request.get(origin + "/__fixtures/signin-mail")))
    .map(row => row.message.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0]).filter(Boolean);
  const confirm = async (browserPage, signInLink) => {
    assert.ok(signInLink, "native sign-in produced a captured magic link");
    await browserPage.goto(signInLink);
    await browserPage.locator('form[action="/auth/confirm"] button').click();
    await expect(browserPage).toHaveURL(link.href);
  };
  const [signInLink] = await signInLinks();
  await confirm(page, signInLink);
  const request = page.getByRole("region", { name: "Booking approval request" });
  await expect(request.getByRole("heading", { name: invitee.name })).toBeVisible();
  await expect(page.getByText(other.email, { exact: false })).toHaveCount(0);
  await request.getByRole("button", { name: "Approve request", exact: true }).click();
  await expect(request.getByText("This request was approved.", { exact: true })).toBeVisible();
  const replay = await anonymous.request.post(origin + detail + "/decision", { headers, data: { decision: "approve" } });
  assert.equal(replay.status(), 409);
  assert.equal((await replay.json()).error.code, "closed");
  await page.reload();
  await expect(request.getByText("This request was approved.", { exact: true })).toBeVisible();
  await expect(request.getByRole("button", { name: "Approve request" })).toHaveCount(0);
  assert.deepEqual((await json(await owner.request.get(origin + "/api/app/booking-approvals"))).map(row => row.inviteeEmail), [other.email]);

  await json(await post("/__fixtures/deliver", {}));
  await json(await post("/__fixtures/deliver", {}));
  const final = await status();
  assert.deepEqual(final.bookings.map(row => [row.id, row.invitee_email, row.state]), [[target.bookingId, invitee.email, "confirmed"]]);
  assert.equal(mail(final).filter(message => message.to === invitee.email && /^Confirmed:/.test(message.subject)).length, 1);
  const native = await browser.newContext({ javaScriptEnabled: false });
  const nativePage = await native.newPage();
  await nativePage.goto(link.href);
  await nativePage.getByLabel("Email address").fill(operatorEmail);
  await nativePage.getByRole("button", { name: "Send magic link" }).click();
  await expect(nativePage).toHaveURL(url => url.pathname === "/signin" && url.searchParams.get("returnTo") === destination);
  await confirm(nativePage, (await signInLinks()).find(value => value !== signInLink));
  console.log("EVENT-008: captured host mail opens only its own request after native sign-in, and replay confirms once.");
} finally {
  await browser.close();
}

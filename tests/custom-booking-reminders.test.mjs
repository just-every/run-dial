import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { contract } from "./contract.mjs";
import { startWebhookRuntime } from "./booking-wire/webhook-runtime.mjs";
import { wireMail, recipient, textBody, htmlBody } from "./booking-wire/mail-contracts.mjs";

contract("FLOW-001", "custom invitee reminders follow the current booking and show their delivery status", async context => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`, state = await mkdtemp(join(tmpdir(), "dial-custom-reminder-"));
  const runtime = await startWebhookRuntime({ state, port, origin });
  context.after(async () => { await runtime.dispose(); await rm(state, { recursive: true, force: true }); });
  let cookie;
  const call = (path, { body, method = body === undefined ? "GET" : "POST", anonymous = false } = {}) => fetch(origin + path, {
    method, redirect: "manual", headers: { origin, "content-type": "application/json", ...(!anonymous && cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = async (path, options = {}, expected = 200) => {
    const response = await call(path, options);
    assert.equal(response.status, expected, `${options.method ?? (options.body ? "POST" : "GET")} ${path.split("?")[0]}`);
    return response.json();
  };

  await json("/wire/init", { body: {} });
  const bootstrap = await call("/auth/bootstrap", { body: {
    token: "dial-test-only-setup-token-at-least-32", displayName: "Synthetic Dial Owner", returnTo: "/app",
  } });
  assert.equal(bootstrap.status, 303);
  cookie = bootstrap.headers.get("set-cookie").split(";")[0];
  const { eventId } = await json("/__fixtures/setup", { body: {} });
  await json("/wire/control", { body: { name: "google-conference", value: "success" } });
  const event = await json(`/api/app/event-types/${eventId}`);
  const path = `/api/app/event-types/${eventId}/custom-reminder`;
  const settings = { enabled: true, offsetMinutes: 15, subject: "Prepare for {event name}", text: "Hi {invitee first name}, see you {date and time}. <details>" };
  const save = (body, options = {}, expected = 200) => json(path, { method: "PUT", body, ...options }, expected);
  await json(path, { anonymous: true }, 401);
  await save(settings, { anonymous: true }, 401);
  await save({ ...settings, offsetMinutes: 0 }, {}, 400);
  await save({ ...settings, text: "{unknown}" }, {}, 400);
  assert.equal((await json(path)).settings.enabled, false);
  assert.deepEqual(await save(settings), { settings, deliveries: [] });

  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const base = `/api/public/book/dial-host/${event.slug}`;
  const address = index => `custom-reminder-${index}@example.test`;
  async function book(index) {
    const slots = await json(`${base}/availability?week=${week}&inviteeTimezone=UTC`, { anonymous: true });
    const { startAt } = slots.slots[0];
    const { nonce } = await json(`${base}/selection`, { body: { startAt, inviteeTimezone: "UTC" }, anonymous: true }, 201);
    return json(`${base}/confirm`, { anonymous: true, body: { nonce, startAt, inviteeTimezone: "UTC",
      name: "Taylor Guest", email: address(index), answers: { [event.questions[0].key]: "Preparation" },
    } }, 201);
  }
  const due = booking => Date.parse(booking.occurrence.startAt) - 15 * 60_000;
  const deliveries = async booking => (await json(path)).deliveries.filter(row => row.bookingId === booking.bookingReference);
  const manage = booking => "/api/public" + new URL(booking.manageUrl).pathname;
  const tick = async at => {
    const response = await json("/__fixtures/booking-delivery-clock", { body: { now: new Date(at).toISOString() } });
    assert.equal(response.acknowledged, response.enqueued);
  };
  const messages = async () => wireMail(await json("/wire/state")).filter(mail => mail.subject === `Prepare for ${event.title}`);

  const first = await book(1);
  const [original] = await deliveries(first);
  assert.equal(Date.parse(original.scheduledAt), due(first));
  assert.equal(original.status, "scheduled");
  const slot = (await json(`${manage(first)}/reschedule/availability?week=${week}`)).slots
    .find(row => Date.parse(row.startAt) > Date.parse(first.occurrence.startAt) + 60 * 60_000);
  assert.ok(slot);
  const { nonce } = await json(`${manage(first)}/reschedule/selection`, { body: { startAt: slot.startAt, inviteeTimezone: "UTC" } }, 201);
  const change = { nonce, startAt: slot.startAt, inviteeTimezone: "UTC", reason: "New time" };
  const moved = await json(`${manage(first)}/reschedule`, { body: change });
  await json(`${manage(first)}/reschedule`, { body: change });

  const [replacement, skipped] = await deliveries(first);
  assert.equal(replacement.status, "scheduled");
  assert.equal(Date.parse(replacement.scheduledAt), due(moved));
  assert.equal(skipped.id, original.id);
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.reason, "superseded_occurrence");
  await tick(due(first));
  await tick(due(moved) - 1);
  assert.equal((await messages()).length, 0, "no message at the original due time or immediately before the new time");
  await tick(due(moved));
  await tick(due(moved));
  await tick(due(moved) + 60_000);
  const sent = await messages();
  assert.equal(sent.length, 1, "only one provider send across repeated Cron and Queue passes");
  assert.deepEqual(recipient(sent[0]), [address(1)]);
  assert.match(textBody(sent[0]), /Hi Taylor, see you .+<details>/);
  assert.match(htmlBody(sent[0]), /&lt;details&gt;/);
  assert.equal((await deliveries(first))[0].status, "sent");

  const cancelled = await book(2);
  await json(`${manage(cancelled)}/cancel`, { body: { reason: "Plans changed" } });
  await tick(due(cancelled));
  await tick(due(cancelled) + 60_000);
  assert.equal((await messages()).length, 1, "cancellation suppresses the invitee reminder");
  const [cancelledDelivery] = await deliveries(cancelled);
  assert.equal(cancelledDelivery.status, "skipped");
  assert.equal(cancelledDelivery.reason, "superseded_occurrence");
});

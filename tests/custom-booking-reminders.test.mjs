import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { contract } from "./contract.mjs";
import { startWebhookRuntime } from "./booking-wire/webhook-runtime.mjs";
import { customReminderBrowserJourney } from "./booking-axe/custom-reminder.mjs";
import { wireMail, recipient, textBody, htmlBody, utcOffset } from "./booking-wire/mail-contracts.mjs";

contract("FLOW-001", "custom invitee reminders follow the current booking and show their delivery status", async context => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`, state = await mkdtemp(join(tmpdir(), "dial-custom-reminder-"));
  const runtime = await startWebhookRuntime({ state, port, origin, bookingDeliveryClock: true });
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
  const policyPath = `/api/app/event-types/${eventId}/booking-policy`;
  const lockedTimezone = "America/New_York";
  await json(policyPath, { method: "PUT", body: { ...await json(policyPath), lockedTimezone } });
  const event = await json(`/api/app/event-types/${eventId}`);
  const path = `/api/app/event-types/${eventId}/custom-reminder`;
  const settings = { enabled: true, offsetMinutes: 15, subject: "Prepare for {event name}", text: "Hi {invitee first name}, see you {date and time}. <details>" };
  const preview = (options = {}, expected = 200) => json(`${path}/preview`, { body: settings, ...options }, expected);
  const save = (body, options = {}, expected = 200) => json(path, { method: "PUT", body, ...options }, expected);
  await json(path, { anonymous: true }, 401);
  await save(settings, { anonymous: true }, 401);
  await preview({ anonymous: true }, 401);
  const example = await preview();
  assert.equal(example.source, "example");
  assert.match(example.text, /Hi Taylor, see you .+America\/New_York/);
  assert.match(example.text, /\[Booking management link\]/);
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
  const snapshot = () => json("/wire/state");
  const messages = async () => wireMail(await snapshot()).filter(mail => mail.subject === `Prepare for ${event.title}`);

  const first = await book(1);
  const copy = await json(`/api/app/event-types/${eventId}/duplicate`, { body: {} }, 201);
  const copyPath = `/api/app/event-types/${copy.id}/custom-reminder`;
  assert.deepEqual(await json(copyPath), { settings, deliveries: [] });
  const copyPreview = await json(`${copyPath}/preview`, { body: settings });
  assert.equal(copyPreview.source, "example", "a different event's booking does not enter the preview");
  const issued = (await snapshot()).delivery_outbox.length;
  const real = await preview();
  assert.equal(real.source, "booking");
  assert.ok(real.text.includes(utcOffset(first.occurrence.startAt, lockedTimezone)));
  assert.match(real.text, /\[Booking management link\]/);
  assert.equal((await snapshot()).delivery_outbox.length, issued, "preview creates no outbound command");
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
  const updatedPreview = await preview();
  assert.notEqual(updatedPreview.text, real.text, "preview follows the current booking time");
  await json("/wire/control", { body: { name: `mail-rate-limited:${address(1)}`, value: 1 } });
  await tick(due(moved));
  assert.equal((await deliveries(first))[0].status, "retrying");
  assert.equal((await messages()).length, 1, "the first provider request was throttled");
  await tick(due(moved) + 59_999);
  assert.equal((await messages()).length, 1, "delivery waits for the retry to become due");
  await tick(due(moved) + 60_000);
  await tick(due(moved) + 60_000);
  await tick(due(moved) + 120_000);
  const sent = await messages();
  assert.equal(sent.length, 2, "one throttled request and one accepted send across repeated Cron and Queue passes");
  assert.deepEqual(sent[1], sent[0], "the retry sends the same content and provider identity");
  assert.deepEqual(recipient(sent[1]), [address(1)]);
  assert.equal(textBody(sent[1]).replace(moved.manageUrl, "[Booking management link]"), updatedPreview.text);
  assert.match(htmlBody(sent[1]), /&lt;details&gt;/);
  assert.equal((await deliveries(first))[0].status, "sent");
  const wire = await snapshot();
  const job = wire.delivery_outbox.find(row => row.id === replacement.id);
  assert.equal(wire.base_mail_dispatch.filter(row => row.delivery_id === job.idempotency_key && row.state === "accepted").length, 1);

  const cancelled = await book(2);
  await json(`${manage(cancelled)}/cancel`, { body: { reason: "Plans changed" } });
  await tick(due(cancelled));
  await tick(due(cancelled) + 60_000);
  assert.equal((await messages()).length, 2, "cancellation suppresses the invitee reminder");
  const [cancelledDelivery] = await deliveries(cancelled);
  assert.equal(cancelledDelivery.status, "skipped");
  assert.equal(cancelledDelivery.reason, "booking_cancelled");

  const disabled = await book(3);
  await save({ ...settings, enabled: false });
  const [disabledDelivery] = await deliveries(disabled);
  assert.equal(disabledDelivery.reason, "workflow_reminder_disabled");
  const bookingPath = `/api/app/bookings/${disabled.bookingReference}`;
  assert.equal((await json(`${bookingPath}/deliveries`)).find(row => row.id === disabledDelivery.id).state, "skipped");
  await json(`${bookingPath}/deliveries/${disabledDelivery.id}/retry`, { method: "POST" }, 409);
  const matching = `query=${encodeURIComponent(address(3))}`;
  assert.deepEqual(await json(`/api/app/bookings?${matching}&deliveryFailed=true`), []);
  assert.deepEqual((await json(`/api/app/bookings?${matching}&deliveryFailed=false`)).map(row => row.id), [disabled.bookingReference]);
  await save(settings);
  await tick(due(disabled));
  assert.equal((await messages()).length, 2, "reenabling never revives a suppressed command");
  await json(bookingPath, { method: "DELETE" }, 202);
  assert.deepEqual(await deliveries(disabled), [], "booking erasure removes the reminder log");
  assert.equal((await deliveries(first))[0].status, "sent", "another booking's log remains visible");
});

contract("FLOW-001", "hosts can edit, preview and check custom invitee reminders in Event Types", customReminderBrowserJourney);

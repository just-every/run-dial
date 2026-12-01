import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWebhookRuntime } from "./booking-wire/webhook-runtime.mjs";
import { contract } from "./contract.mjs";

contract("FLOW-003", "post-meeting mail follows the replacement time, skips cancellations, and waits for attendance", async context => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const state = await mkdtemp(join(tmpdir(), "dial-workflow-follow-up-"));
  const runtime = await startWebhookRuntime({ state, port, origin, controlledClock: true });
  context.after(async () => { await runtime.dispose(); await rm(state, { recursive: true, force: true }); });

  let cookie;
  const call = (path, { body, method = body === undefined ? "GET" : "POST", anonymous = false } = {}) => fetch(origin + path, {
    method, redirect: "manual",
    headers: { origin, "content-type": "application/json", ...(!anonymous && cookie ? { cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = async (path, options, expected = 200) => {
    const response = await call(path, options);
    const result = await response.json();
    assert.equal(response.status, expected, `${path}: ${JSON.stringify(result.error ?? "")}`);
    return result;
  };
  await json("/wire/init", { body: {} });
  const bootstrap = await call("/auth/bootstrap", { body: {
    token: "dial-test-only-setup-token-at-least-32", displayName: "Synthetic Dial Owner", returnTo: "/app",
  } });
  assert.equal(bootstrap.status, 303);
  cookie = bootstrap.headers.get("set-cookie").split(";")[0];
  const { eventId } = await json("/__fixtures/setup", { body: {} });
  await json("/wire/control", { body: { name: "google-conference", value: "success" } });

  const settingsPath = id => `/api/app/event-types/${id}/follow-up`;
  const saveSettings = (id, body, expected) => json(settingsPath(id), { method: "PUT", body }, expected);
  const settings = {
    enabled: true, delayMinutes: 45, requiresAttendance: false,
    subject: "Synthetic follow-up resources", text: "Thanks for meeting. Resources: https://example.test/next",
  };
  assert.equal((await json(settingsPath(eventId))).enabled, false);
  await json(settingsPath(eventId), { anonymous: true, method: "PUT", body: settings }, 401);
  await json(settingsPath(eventId), { method: "PUT", body: { ...settings, delayMinutes: -1 } }, 400);
  await saveSettings("0".repeat(26), settings, 404);
  assert.deepEqual(await saveSettings(eventId, settings), settings);
  const source = await json(`/api/app/event-types/${eventId}`);
  const copy = await json(`/api/app/event-types/${eventId}/duplicate`, { body: {} }, 201);
  assert.deepEqual(await json(settingsPath(copy.id)), settings, "the draft copy inherits the follow-up setup");
  const attendedOnly = { ...settings, requiresAttendance: true, subject: "Synthetic attended-only follow-up" };
  await saveSettings(copy.id, attendedOnly);
  await json(`/api/app/event-types/${copy.id}/publish`, { body: {} });
  assert.deepEqual(await json(settingsPath(eventId)), settings, "editing the copy leaves source settings intact");

  const minute = 60_000;
  const week = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  const publicPath = event => `/api/public/book/dial-host/${event.slug}`;
  const { slots } = await json(`${publicPath(source)}/availability?week=${week}&inviteeTimezone=UTC`, { anonymous: true });
  assert.ok(slots.length >= 28);
  const email = name => `synthetic-follow-up-${name}@example.test`;
  const book = async (event, slot, name) => {
    const base = publicPath(event);
    const selection = { startAt: slot.startAt, inviteeTimezone: "UTC" };
    const { nonce } = await json(`${base}/selection`, { body: selection, anonymous: true }, 201);
    const booked = await json(`${base}/confirm`, { anonymous: true, body: {
      ...selection, nonce, name: `Synthetic ${name}`, email: email(name), answers: { [event.questions[0].key]: "Follow-up fixture" },
    } }, 201);
    return { id: booked.bookingReference, email: email(name), endAt: Date.parse(slot.endAt) };
  };
  const moved = await book(source, slots[0], "moved");
  const cancelled = await book(source, slots[3], "cancelled");
  const attended = await book(copy, slots[12], "attended");
  const noShow = await book(copy, slots[15], "no-show");
  const edited = await book(source, slots[19], "edited");
  const imported = await book(source, slots[23], "imported");
  const released = await book(source, slots[27], "released");
  await json(`/api/app/bookings/${released.id}/reschedule-request`, {
    body: { message: "Please choose a new time.", releaseTime: true },
  });
  const db = await runtime.getD1Database("DB");
  // Move-in preserves the source's created_at, including dates after enablement.
  await db.prepare("UPDATE bookings SET imported=1 WHERE id=?").bind(imported.id).run();
  const mark = (booking, status) => json(`/api/app/bookings/${booking.id}/attendance`, { body: { status, note: "" } });
  const advance = time => json("/wire/control", { body: { name: "test-clock", value: time } });
  const deliver = () => json("/__fixtures/deliver", { body: {} });
  const cron = async () => {
    const response = await call("/cdn-cgi/local/scheduled?format=json");
    assert.equal(response.status, 200, "native Cron completed");
    await response.arrayBuffer();
  };
  const tick = async time => { await advance(time); await cron(); await deliver(); };
  const sent = async () => (await json("/wire/state")).wire_calls
    .filter(row => new URL(row.url).hostname === "api.sendgrid.com" && row.method === "POST")
    .map(row => JSON.parse(row.body)).filter(mail => [settings.subject, attendedOnly.subject].includes(mail.subject));
  const pendingFollowUp = async id => (await json("/wire/state")).delivery_outbox
    .find(row => row.booking_id === id && JSON.parse(row.payload_json).messageKind === "workflow");

  const firstDue = moved.endAt + settings.delayMinutes * minute;
  await tick(firstDue - 1);
  assert.equal(await pendingFollowUp(moved.id), undefined, "no delivery is queued early");
  await advance(firstDue);
  await cron();
  assert.equal((await pendingFollowUp(moved.id)).state, "pending");
  const movedTo = slots[8];
  const replacement = await json(`/api/app/bookings/${moved.id}/reschedule`, { body: { startAt: movedTo.startAt, inviteeTimezone: "UTC" } });
  assert.equal(replacement.occurrence.endAt, movedTo.endAt);
  await deliver();
  assert.equal((await pendingFollowUp(moved.id)).last_error_code, "superseded_occurrence");

  const cancelDue = cancelled.endAt + settings.delayMinutes * minute;
  await advance(cancelDue);
  await cron();
  assert.equal((await pendingFollowUp(cancelled.id)).state, "pending");
  const cancellation = await json(`/api/app/bookings/${cancelled.id}/cancel`, { body: { reason: "Synthetic cancellation" } });
  assert.equal(cancellation.state, "cancelled");
  await deliver();

  const movedDue = Date.parse(movedTo.endAt) + settings.delayMinutes * minute;
  await tick(movedDue - 1);
  assert.deepEqual(await sent(), [], "queued commands for the old and cancelled times send nothing");
  await tick(movedDue);
  const first = await sent();
  assert.equal(first.length, 1);
  assert.equal(first[0].personalizations[0].to[0].email, moved.email);
  assert.deepEqual(first[0].content, [{ type: "text/plain", value: settings.text }]);

  const gatedDue = noShow.endAt + settings.delayMinutes * minute;
  await tick(gatedDue);
  assert.equal((await sent()).length, 1, "both bookings are overdue and still waiting for attendance");
  await mark(noShow, "no_show");
  await tick(gatedDue + minute);
  assert.equal((await sent()).length, 1, "a no-show mark is insufficient");
  await mark(attended, "attended");
  await cron();
  const queuedAttendance = await pendingFollowUp(attended.id);
  assert.equal(queuedAttendance.state, "pending");
  await mark(attended, "no_show");
  await deliver();
  await tick(gatedDue + 2 * minute);
  assert.equal((await sent()).length, 1, "correcting the mark while mail is queued keeps it unsent");
  const waitingAttendance = await pendingFollowUp(attended.id);
  assert.equal(waitingAttendance.id, queuedAttendance.id, "the original command waits for attendance");
  assert.equal(waitingAttendance.state, "pending");
  assert.equal(waitingAttendance.attempts, 0, "waiting spends no provider attempts");
  await mark(attended, "attended");
  await mark(attended, "attended");
  await tick(gatedDue + 3 * minute);
  await tick(gatedDue + 4 * minute);
  const messages = await sent();
  assert.deepEqual(messages.map(mail => [mail.subject, mail.personalizations[0].to[0].email]), [
    [settings.subject, moved.email], [attendedOnly.subject, attended.email],
  ]);

  await advance(edited.endAt + settings.delayMinutes * minute);
  await cron();
  assert.equal((await pendingFollowUp(edited.id)).state, "pending");
  const updatedSettings = { ...settings, delayMinutes: 75, text: "Here are the updated resources." };
  assert.deepEqual(await saveSettings(eventId, updatedSettings), updatedSettings);
  await deliver();
  assert.equal((await pendingFollowUp(edited.id)).last_error_code, "workflow_authority_revoked");
  const editedDue = edited.endAt + updatedSettings.delayMinutes * minute;
  await tick(editedDue - 1);
  assert.equal((await sent()).length, 2, "editing the delay postpones an unsent follow-up");
  await advance(editedDue);
  await cron();
  assert.deepEqual(await saveSettings(eventId, updatedSettings), updatedSettings);
  await deliver();
  const finalMessages = await sent();
  assert.equal(finalMessages.length, 3, "saving the same settings keeps the queued message valid");
  assert.equal(finalMessages[2].personalizations[0].to[0].email, edited.email);
  assert.deepEqual(finalMessages[2].content, [{ type: "text/plain", value: updatedSettings.text }]);
  await tick(imported.endAt + updatedSettings.delayMinutes * minute);
  assert.equal(await pendingFollowUp(imported.id), undefined, "source bookings never notify through follow-up on move-in");
  await tick(released.endAt + updatedSettings.delayMinutes * minute);
  assert.equal(await pendingFollowUp(released.id), undefined, "an occurrence released while the invitee picks a new time sends nothing");
  assert.equal((await sent()).length, 3);

  // A booking-created rule enabled before the source date still cannot mail an imported booking.
  const welcomeId = "synthetic-booking-created-rule";
  await db.prepare(`INSERT INTO workflow_rules
    (id, name, event_type_id, operator_id, enabled, enabled_at, subject, text, created_at, updated_at)
    SELECT ?, 'Welcome', event_type_id, operator_id, 1, created_at, 'Welcome', 'Thanks for booking.', created_at, updated_at
    FROM workflow_rules WHERE event_type_id=? AND delay_minutes IS NOT NULL`).bind(welcomeId, eventId).run();
  await cron();
  const welcomeBookings = (await db.prepare("SELECT booking_id FROM workflow_dispatches WHERE workflow_id=?")
    .bind(welcomeId).all()).results.map(row => row.booking_id);
  assert.ok(welcomeBookings.includes(moved.id), "booking-created rules still dispatch for eligible native bookings");
  assert.ok(!welcomeBookings.includes(imported.id), "booking-created rules never dispatch for imported bookings");
});

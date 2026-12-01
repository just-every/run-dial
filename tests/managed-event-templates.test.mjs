import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contract } from "./contract.mjs";
import { startWebhookRuntime } from "./booking-wire/webhook-runtime.mjs";

contract("TEAM-006", "an owner distributes a managed event to three hosts and updates future offers without changing bookings", async context => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const state = await mkdtemp(join(tmpdir(), "dial-managed-templates-"));
  const runtime = await startWebhookRuntime({ state, port, origin });
  context.after(async () => { await runtime.dispose(); await rm(state, { recursive: true, force: true }); });
  const db = await runtime.getD1Database("DB");
  let cookie;
  async function call(path, { body, method = body === undefined ? "GET" : "POST", anonymous = false, expected = 200 } = {}) {
    const response = await fetch(origin + path, {
      method, redirect: "manual", headers: { origin, "content-type": "application/json",
        ...(!anonymous && cookie ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    assert.equal(response.status, expected, `${method} ${path.split("?")[0]}: ${response.status >= 400 ? text : ""}`);
    return { data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null, response };
  }
  const json = async (path, options) => (await call(path, options)).data;
  await json("/wire/init", { body: {} });
  const { response } = await call("/auth/bootstrap", { body: {
    token: "dial-test-only-setup-token-at-least-32", displayName: "Synthetic Dial Owner", returnTo: "/app",
  }, expected: 303 });
  cookie = response.headers.get("set-cookie").split(";")[0];
  const { eventId } = await json("/__fixtures/setup", { body: {} });
  await json("/wire/control", { body: { name: "google-conference", value: "success" } });

  const hostIds = ["one", "two", "three"].map(suffix => `synthetic-template-host-${suffix}`);
  for (const id of hostIds) {
    await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'owner','active',?)")
      .bind(id, `${id}@example.test`, id, Date.now()).run();
  }
  const eventPath = id => `/api/app/event-types/${id}`;
  const templatePath = `/api/app/teams/templates/${eventId}`;
  const source = await json(eventPath(eventId));
  const payload = { operatorIds: hostIds, lockedFields: ["duration"] };
  assert.equal((await json(templatePath, { body: payload, anonymous: true, expected: 401 })).error.code, "session_required");
  const { copies, skipped } = await json(templatePath, { body: payload, expected: 201 });
  assert.deepEqual(skipped, []);
  assert.deepEqual(copies.map(copy => copy.operatorId), hostIds);
  assert.equal(new Set(copies.map(copy => copy.eventId)).size, 3);
  assert.deepEqual((await json(templatePath, { body: payload, expected: 201 })).copies, copies, "retries reuse assigned copies");
  const events = await Promise.all(copies.map(copy => json(eventPath(copy.eventId))));
  for (const event of events) {
    assert.equal(event.status, "draft");
    assert.equal(event.title, source.title);
    assert.equal(event.durationMinutes, source.durationMinutes);
    assert.deepEqual(event.questions, source.questions);
    assert.equal(event.locationType, source.locationType);
    assert.deepEqual(event.availability, source.availability);
  }

  const patch = (event, changes, expected = 200) => json(`${eventPath(event.id)}/details`, {
    method: "PATCH", body: { ...event, availability: undefined, alternativeRequestsEnabled: undefined, ...changes }, expected,
  });
  const first = events[0];
  const previousDuration = source.durationMinutes;
  const nextDuration = previousDuration + 15;
  const duration = { durationMinutes: nextDuration, durationOptionsMinutes: [nextDuration] };
  assert.equal((await patch(first, duration, 409)).error.code, "managed_template_field_locked");
  const local = await patch(first, { description: "Host one’s local description" });
  assert.equal(local.description, "Host one’s local description");
  for (const event of events) await json(`${eventPath(event.id)}/publish`, { body: {} });
  const publicPath = event => `/api/public/book/dial-host/${event.slug}`;
  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const offers = (event, minutes, expected = 200) => json(`${publicPath(event)}/availability?week=${week}&durationMinutes=${minutes}`, { anonymous: true, expected });
  const { slots } = await offers(first, previousDuration);
  assert.ok(slots.length > 0);
  const startAt = slots[0].startAt;
  const { nonce } = await json(`${publicPath(first)}/selection`, { anonymous: true, body: {
    startAt, durationMinutes: previousDuration, inviteeTimezone: "UTC",
  }, expected: 201 });
  const booking = await json(`${publicPath(first)}/confirm`, { anonymous: true, body: {
    nonce, startAt, durationMinutes: previousDuration, inviteeTimezone: "UTC", name: "Managed template guest",
    email: `template-guest-${randomUUID()}@example.test`, answers: Object.fromEntries(first.questions.map(q => [q.key, "Please prepare a demo"])),
  }, expected: 201 });

  await patch(source, { ...duration, description: "Updated shared source description" });
  for (const [index, event] of events.entries()) {
    const updated = await json(eventPath(event.id));
    assert.equal(updated.durationMinutes, nextDuration);
    assert.equal(updated.description, index === 0 ? local.description : source.description);
    await offers(event, previousDuration, 400);
    const future = await offers(event, nextDuration);
    assert.ok(future.slots.length > 0);
    const slot = future.slots[0];
    assert.equal(Date.parse(slot.endAt) - Date.parse(slot.startAt), nextDuration * 60000);
  }
  const retained = await json(`/api/app/bookings/${booking.bookingReference}`);
  assert.equal(retained.durationMinutes, previousDuration);
});

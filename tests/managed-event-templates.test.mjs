import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { confirmAuthLink, localMagicLink } from "./auth-client.mjs";
import { contract } from "./contract.mjs";
import { startWebhookRuntime } from "./booking-wire/webhook-runtime.mjs";
import { runAxe } from "./booking-axe/run-axe.mjs";

contract("TEAM-006", "an owner distributes a managed event to five workspace operators and updates future offers without changing bookings", async context => {
  const reservation = createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const state = await mkdtemp(join(tmpdir(), "dial-managed-templates-"));
  const runtime = await startWebhookRuntime({ state, port, origin });
  context.after(async () => { await runtime.dispose(); await rm(state, { recursive: true, force: true }); });
  const db = await runtime.getD1Database("DB");
  let cookie, credential;
  async function call(path, { body, method = body === undefined ? "GET" : "POST", anonymous = false, session = cookie, machine = false, apiCredential = credential, expected = 200 } = {}) {
    const response = await fetch(origin + path, {
      method, redirect: "manual", headers: { origin, "content-type": "application/json",
        ...(!anonymous && !machine && session ? { cookie: session } : {}),
        ...(machine ? { authorization: `Bearer ${apiCredential}`, "idempotency-key": randomUUID() } : {}) },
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

  const hostIds = ["one", "two", "three", "four", "five"].map(suffix => `synthetic-template-host-${suffix}`);
  for (const id of hostIds) {
    await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'owner','active',?)")
      .bind(id, `${id}@example.test`, id, Date.now()).run();
  }
  const eventPath = id => `/api/app/event-types/${id}`;
  const templatePath = `/api/app/teams/templates/${eventId}`;
  const source = await json(eventPath(eventId));
  const { secret } = await json("/api/app/api-credentials", { body: {
    name: "Synthetic template workflow editor", scopes: ["workflows:manage", "event-types:manage"],
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }, expected: 201 });
  credential = secret;
  const workflow = async (eventTypeId, name) => json("/api/v1/workflows", { machine: true, body: {
    eventTypeId, name, enabled: false, subject: name, text: "Shared event instructions",
  }, expected: 201 });
  const initialRule = await workflow(eventId, "Preparation");
  const pricePath = id => `${eventPath(id)}/price`;
  const price = { amountCents: 4500, durationPrices: [] };
  await json(pricePath(eventId), { method: "PUT", body: price });
  const correspondencePath = id => `${eventPath(id)}/correspondence`;
  const correspondence = await json(correspondencePath(eventId));
  correspondence.templates.confirmationSubject = "Your managed appointment";
  await json(correspondencePath(eventId), { method: "PUT", body: correspondence });
  const payload = { operatorIds: hostIds, lockedFields: ["duration", "title", "questions", "location", "workflows"] };
  const unavailable = await json(templatePath, {
    body: { ...payload, operatorIds: ["outside-this-installation"] }, expected: 201,
  });
  assert.deepEqual(unavailable.copies, []);
  assert.equal(unavailable.skipped[0].reason, "host_unavailable");
  assert.equal((await json(templatePath)).lockedFields, null, "a refused distribution saves no lock settings");
  assert.equal((await json(templatePath, { body: payload, anonymous: true, expected: 401 })).error.code, "session_required");
  const { copies, skipped } = await json(templatePath, { body: payload, expected: 201 });
  assert.deepEqual(skipped, []);
  assert.deepEqual(copies.map(copy => copy.operatorId), hostIds);
  assert.equal(new Set(copies.map(copy => copy.eventId)).size, hostIds.length);
  assert.deepEqual((await json(templatePath, { body: payload, expected: 201 })).copies, copies, "retries reuse assigned copies");
  assert.equal((await json(templatePath, { body: { ...payload, lockedFields: ["title"] }, expected: 409 })).error.code, "locks_already_set");
  assert.equal((await json(eventPath(eventId), { method: "DELETE", expected: 409 })).error.code, "managed_template_has_copies");
  const events = await Promise.all(copies.map(copy => json(eventPath(copy.eventId))));
  for (const event of events) {
    assert.equal(event.status, "draft");
    assert.equal(event.title, source.title);
    assert.equal(event.durationMinutes, source.durationMinutes);
    assert.deepEqual(event.questions, source.questions);
    assert.equal(event.locationType, source.locationType);
    assert.deepEqual(event.availability, source.availability);
    assert.deepEqual(event.managedTemplate.lockedFields, [...payload.lockedFields].sort());
    assert.deepEqual(await json(correspondencePath(event.id)), correspondence);
    assert.equal((await json(pricePath(event.id))).amountCents, price.amountCents);
    await json(pricePath(event.id), { method: "PUT", body: { ...price, amountCents: null } });

  }

  const patch = (event, changes, expected = 200, session = cookie) => json(`${eventPath(event.id)}/details`, {
    method: "PATCH", body: { ...event, availability: undefined, alternativeRequestsEnabled: undefined, ...changes }, expected, session,
  });
  const first = events[0];
  const previousDuration = source.durationMinutes;
  const nextDuration = previousDuration + 15;
  const duration = { durationMinutes: nextDuration, durationOptionsMinutes: [nextDuration] };
  await json("/api/auth/magic-links", { body: { email: `${hostIds[0]}@example.test` }, anonymous: true, expected: 202 });
  const login = await confirmAuthLink((await localMagicLink(origin)).developmentLink);
  assert.equal(login.status, 303);
  const hostSession = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await json("/api/app/session", { session: hostSession })).operator.id, hostIds[0]);
  const { hosts } = await json("/api/app/api-hosts");
  const partition = hosts.find(host => host.operatorId === hostIds[0]);
  const { secret: copyCredential } = await json("/api/app/api-credentials", { body: {
    name: "Synthetic copy host credential", hostId: partition.id, scopes: ["event-types:manage"],
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }, expected: 201 });
  const scopedEvents = await json("/api/v1/event-types", { machine: true, apiCredential: copyCredential });
  assert.deepEqual(scopedEvents.data.map(event => event.id), [first.id]);
  assert.equal((await json(`/api/v1/event-types/${events[1].id}`, { method: "PUT", machine: true,
    apiCredential: copyCredential, body: { ...events[1], ...duration }, expected: 404 })).error.code, "not_found");
  assert.equal((await json(`/api/app/api-hosts/${partition.id}/events`, { body: {
    eventTypeId: events[1].id, transferBookings: true,
  }, expected: 409 })).error.code, "managed_template_host_locked");
  const refusal = await patch(first, duration, 409, hostSession);
  assert.equal(refusal.error.code, "managed_template_field_locked");
  assert.deepEqual(refusal.error.details, ["durationMinutes"]);
  const { id: hostId } = await json("/api/app/profile");
  const { secret: hostCredential } = await json("/api/app/api-credentials", { body: {
    name: "Synthetic source host credential", hostId, scopes: ["event-types:manage", "workflows:manage"],
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }, expected: 201 });
  assert.equal((await json(`/api/v1/event-types/${eventId}`, { method: "PUT", machine: true, apiCredential: hostCredential,
    body: { ...source, ...duration }, expected: 403 })).error.code, "scope_forbidden");
  assert.equal((await json(`/api/v1/workflows/${initialRule.id}`, { method: "PATCH", machine: true, apiCredential: hostCredential,
    body: { enabled: true }, expected: 403 })).error.code, "scope_forbidden");
  assert.equal((await patch(first, { title: "Local title" }, 409, hostSession)).error.code, "managed_template_field_locked");
  const originalQuestion = first.questions[0];
  const newQuestions = [{ ...originalQuestion, label: "Updated preparation question" }];
  assert.equal((await patch(first, { questions: newQuestions }, 409, hostSession)).error.code, "managed_template_field_locked");
  const location = { locationType: "fixed_link", locationLabel: "Project meeting", locationValue: "https://meeting.example.test/session", locations: undefined };
  assert.equal((await patch(first, location, 409, hostSession)).error.code, "managed_template_field_locked");
  assert.equal((await json(eventPath(first.id), { method: "PATCH", session: hostSession,
    body: { ...first, ...duration }, expected: 409 })).error.code, "managed_template_field_locked");
  assert.equal((await json(`/api/v1/event-types/${first.id}`, { method: "PUT", machine: true,
    body: { ...first, ...duration }, expected: 409 })).error.code, "managed_template_field_locked");
  const local = await patch(first, { description: "Host one’s local description", slug: "host-one-consultation" }, 200, hostSession);
  const localCorrespondence = { ...correspondence, templates: {
    ...correspondence.templates, confirmationSubject: "Host one’s booking",
    calendarDescription: `Preparation: {answer.${originalQuestion.key}}`,
  } };
  await json(correspondencePath(first.id), { method: "PUT", session: hostSession, body: localCorrespondence });
  const rules = () => json("/api/v1/workflows", { machine: true }).then(result => result.data);
  const assignedRules = (await rules()).filter(rule => events.some(event => event.id === rule.eventTypeId));
  assert.equal(assignedRules.length, hostIds.length);
  assert.ok(assignedRules.every(rule => rule.id !== initialRule.id && rule.text === initialRule.text));
  assert.equal((await json(`/api/v1/workflows/${assignedRules[0].id}`, { machine: true, method: "PATCH",
    body: { text: "Local workflow change" }, expected: 409 })).error.code, "managed_template_field_locked");
  await json(`/api/v1/workflows/${initialRule.id}`, { machine: true, method: "PATCH", body: { text: "Revised shared instructions" } });
  assert.ok((await rules()).filter(rule => assignedRules.some(copy => copy.id === rule.id))
    .every(rule => rule.text === "Revised shared instructions"));
  const extraRule = await workflow(eventId, "Follow-up");
  assert.equal((await rules()).filter(rule => rule.name === extraRule.name).length, hostIds.length + 1);
  await json(`/api/v1/workflows/${extraRule.id}`, { machine: true, method: "DELETE" });
  assert.equal((await rules()).filter(rule => rule.name === extraRule.name).length, 0);
  assert.equal(local.description, "Host one’s local description");
  for (const event of events) await json(`${eventPath(event.id)}/publish`, { body: {} });
  const publicPath = event => `/api/public/book/dial-host/${event.slug}`;
  const week = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const offers = (event, minutes, expected = 200) => json(`${publicPath(event)}/availability?week=${week}&durationMinutes=${minutes}`, { anonymous: true, expected });
  const { slots } = await offers(local, previousDuration);
  assert.ok(slots.length > 0);
  const startAt = slots[0].startAt;
  const { nonce } = await json(`${publicPath(local)}/selection`, { anonymous: true, body: {
    startAt, durationMinutes: previousDuration, inviteeTimezone: "UTC",
  }, expected: 201 });
  const booking = await json(`${publicPath(local)}/confirm`, { anonymous: true, body: {
    nonce, startAt, durationMinutes: previousDuration, inviteeTimezone: "UTC", name: "Managed template guest",
    email: `template-guest-${randomUUID()}@example.test`, answers: Object.fromEntries(first.questions.map(q => [q.key, "Please prepare a demo"])),
  }, expected: 201 });

  assert.equal((await patch(source, { questions: [], ...duration }, 409)).error.code, "managed_template_question_in_use");
  assert.equal((await json(eventPath(eventId))).durationMinutes, previousDuration);
  await patch(source, { ...duration, ...location, questions: newQuestions,
    title: "Updated managed template", description: "Updated shared source description" });
  for (const [index, event] of events.entries()) {
    const updated = await json(eventPath(event.id));
    assert.equal(updated.durationMinutes, nextDuration);
    assert.equal(updated.description, index === 0 ? local.description : source.description);
    assert.equal(updated.slug, index === 0 ? local.slug : event.slug);
    assert.equal(updated.title, "Updated managed template");
    assert.equal(updated.locationValue, location.locationValue);
    assert.deepEqual(updated.questions, newQuestions);
    await offers(updated, previousDuration, 400);
    const future = await offers(updated, nextDuration);
    assert.ok(future.slots.length > 0);
    const slot = future.slots[0];
    assert.equal(Date.parse(slot.endAt) - Date.parse(slot.startAt), nextDuration * 60000);
  }
  assert.deepEqual(await json(correspondencePath(first.id)), localCorrespondence);
  assert.equal((await json(pricePath(eventId))).amountCents, price.amountCents);
  assert.equal((await json(pricePath(first.id))).amountCents, null);
  const retained = await json(`/api/app/bookings/${booking.bookingReference}`);
  assert.equal(retained.durationMinutes, previousDuration);

  // Duration propagation must also respect unlocked, independently managed prices.
  const perDuration = { amountCents: null, durationPrices: [{ durationMinutes: nextDuration, amountCents: 5900 }] };
  await json(pricePath(first.id), { method: "PUT", body: perDuration });
  const otherDuration = nextDuration + 15;
  assert.equal((await patch(await json(eventPath(eventId)), {
    durationMinutes: otherDuration, durationOptionsMinutes: [otherDuration],
  }, 409)).error.code, "managed_template_payment_conflict");
  assert.equal((await json(eventPath(eventId))).durationMinutes, nextDuration);
  assert.equal((await json(pricePath(first.id))).durationPrices[0].amountCents, 5900);

  const paymentSource = await json(`${eventPath(eventId)}/duplicate`, { body: {}, expected: 201 });
  const paymentTemplate = `/api/app/teams/templates/${paymentSource.id}`;
  const termsPath = id => `${eventPath(id)}/payment-terms`;
  const terms = { deposit: { kind: "fixed", amountCents: 1000 }, balanceDueHours: 12,
    freeWindowHours: 48, lateCancelFeeCents: 2000, noShowFeeCents: 2500 };
  await json(pricePath(paymentSource.id), { method: "PUT", body: price });
  await json(termsPath(paymentSource.id), { method: "PUT", body: terms });
  const paymentCopies = (await json(paymentTemplate, {
    body: { operatorIds: hostIds.slice(0, 2), lockedFields: ["payment"] }, expected: 201,
  })).copies;
  const [{ eventId: paidCopy }, { eventId: otherCopy }] = paymentCopies;
  assert.equal((await json(pricePath(paidCopy))).amountCents, price.amountCents);
  assert.deepEqual((await json(termsPath(paidCopy))).deposit, terms.deposit);
  assert.equal((await json(pricePath(paidCopy), { method: "PUT", body: { ...price, amountCents: 6000 }, session: hostSession,
    expected: 409 })).error.code, "managed_template_field_locked");
  assert.equal((await json(termsPath(paidCopy), { method: "PUT", body: { ...terms, balanceDueHours: 15 }, session: hostSession,
    expected: 409 })).error.code, "managed_template_field_locked");

  // Payment and duration locks can be selected independently.
  const localDuration = { durationMinutes: otherDuration, durationOptionsMinutes: [otherDuration] };
  await patch(await json(eventPath(paidCopy)), localDuration);
  const incompatiblePrice = { amountCents: null, durationPrices: [{ durationMinutes: nextDuration, amountCents: 6500 }] };
  assert.equal((await json(pricePath(paymentSource.id), { method: "PUT", body: incompatiblePrice,
    expected: 409 })).error.code, "managed_template_payment_conflict");
  for (const id of [paymentSource.id, paidCopy, otherCopy]) assert.equal((await json(pricePath(id))).amountCents, price.amountCents);

  const newPrice = { ...price, amountCents: 6500 };
  const newTerms = { ...terms, deposit: { kind: "percent", percent: 25 }, balanceDueHours: 24 };
  await json(pricePath(paymentSource.id), { method: "PUT", body: newPrice });
  await json(termsPath(paymentSource.id), { method: "PUT", body: newTerms });
  for (const { eventId: id } of paymentCopies) {
    assert.equal((await json(pricePath(id))).amountCents, newPrice.amountCents);
    const { version, ...savedTerms } = await json(termsPath(id));
    assert.equal(version, 2);
    assert.deepEqual(savedTerms, newTerms);
  }
  assert.equal((await json(eventPath(paidCopy))).durationMinutes, otherDuration);
});

contract("TEAM-006", "the event editor distributes a template and displays read-only duration and payment controls", context =>
  runAxe(context, "tests/booking-axe/managed-template.mjs"));

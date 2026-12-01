import assert from "node:assert/strict";
import { ulid } from "ulid";
import { confirmAuthLink } from "./auth-client.mjs";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";

const reportPath = "/api/app/reports/round-robin";
const auditPath = "/api/app/audit/round-robin";
const day = 86_400_000;

async function invite(runtime, kind, name) {
  const email = `${name}@dial.test`;
  const { operator } = await runtime.data(`/api/app/${kind}`, { email }, 201);
  return { id: operator.id, cookie: await signInFromMail(runtime, email) };
}

async function signInFromMail(runtime, email) {
  const messages = await runtime.data("/__test/mail");
  const link = messages.find(({ message }) => message.to.includes(email))?.message.text
    .match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0];
  assert.ok(link, "the fixture mailbox received a native invitation");
  const session = await confirmAuthLink(link);
  assert.equal(session.status, 303);
  return session.headers.get("set-cookie").split(";")[0];
}

async function seedBooking(db, event, name, created, state = "confirmed") {
  const id = ulid(), occurrence = ulid();
  const start = new Date(Date.parse(created) + day).toISOString();
  const end = new Date(Date.parse(start) + 1_800_000).toISOString();
  await db.batch([
    db.prepare(`INSERT INTO bookings (id, event_type_id, event_slug, event_title, duration_minutes,
      location_type, location_label, location_value, invitee_name, invitee_email, invitee_name_folded,
      invitee_email_folded, host_timezone, invitee_timezone, state, ical_uid, calendar_required,
      calendar_state, meeting_state, current_occurrence_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 30, 'fixed_link', 'Meeting room', 'https://meet.example.test/room',
        ?, ?, ?, ?, 'UTC', 'UTC', ?, ?, 0, 'succeeded', 'not_required', ?, ?, ?)`)
      .bind(id, event.id, event.slug, event.title, name, `${name.toLowerCase()}@example.test`,
        name.toLowerCase(), `${name.toLowerCase()}@example.test`, state, `${id}@invalid.test`, occurrence, created, created),
    db.prepare(`INSERT INTO booking_occurrences (id, booking_id, sequence, start_at, end_at, occupied_start_at,
      occupied_end_at, host_date, state, is_current, created_at) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?)`)
      .bind(occurrence, id, start, end, start, end, start.slice(0, 10), state === "cancelled" ? state : "current", created),
    db.prepare(`INSERT INTO booking_history (id, booking_id, occurrence_id, action, actor_type, new_start_at, created_at)
      VALUES (?, ?, ?, 'created', 'system', ?, ?)`).bind(ulid(), id, occurrence, start, created),
  ]);
  return id;
}

contract(["TEAM-004", "REPORT-001"], "an admin sees weighted round-robin reports, drills into exact assignments and resets future balancing with workspace audit", async () => {
  const runtime = await bookingRuntime();
  try {
    const { eventId } = await runtime.data("/__fixtures/setup", {});
    const event = await runtime.data(`/api/app/event-types/${eventId}`);
    const admin = await invite(runtime, "api-administrators", "fairness-admin");
    const member = await invite(runtime, "api-administrators", "fairness-member");
    const detachedHost = await runtime.data("/api/app/api-hosts", { operatorId: member.id }, 201);
    await runtime.data(`/api/app/operators/${member.id}/api-role`, { role: "member" });
    await runtime.data("/auth/magic-link", { email: "fairness-member@dial.test" }, 202);
    member.cookie = await signInFromMail(runtime, "fairness-member@dial.test");
    const profile = await runtime.data("/api/app/profile");
    const adminCall = (path, options = {}) => runtime.api(path, { ...options, headers: { cookie: admin.cookie, ...options.headers } });
    const json = async (path, expected = 200, body) => {
      const response = await adminCall(path, body === undefined ? {} : {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      assert.equal(response.status, expected, `${path} returned ${response.status}`);
      return response.json();
    };

    assert.deepEqual(await json(reportPath), { pools: [] });
    const options = await json(`${reportPath}/options`);
    assert.ok(options.hosts.some(host => host.id === detachedHost.id));
    assert.ok(options.events.some(option => option.id === event.id));
    const hosts = [{ hostId: profile.id, weight: 1 }, { hostId: detachedHost.id, weight: 3 }];
    await json(reportPath, 400, { eventTypeId: event.id, hosts: [hosts[0], hosts[0]] });
    await json(reportPath, 400, { eventTypeId: event.id, hosts: [hosts[0], { hostId: ulid(), weight: 3 }] });
    const pool = await json(reportPath, 201, { eventTypeId: event.id, hosts });
    assert.deepEqual((await json(reportPath)).pools.map(({ id }) => id), [pool.id]);
    await json(reportPath, 409, { eventTypeId: event.id, hosts });

    const duplicate = await runtime.data(`/api/app/event-types/${event.id}/duplicate`, {}, 201);
    const otherPool = await json(reportPath, 201, { eventTypeId: duplicate.id, hosts });
    const now = Date.now();
    const seed = (name, age, state) => seedBooking(runtime.db, event, name, new Date(now - age * day).toISOString(), state);
    const [ada, beau, cy, dia, outside, unassigned] = await Promise.all([
      seed("Ada", 1), seed("Beau", 3, "cancelled"), seed("Cy", 10), seed("Dia", 45), seed("Outside", 100), seed("Unassigned", 2),
    ]);
    const record = (bookingId, hostId, status = 201, poolId = pool.id) =>
      json(`${reportPath}/${poolId}/assignments`, status, { bookingId, hostId });
    const otherBooking = await seedBooking(runtime.db, duplicate, "Other", new Date(now - day).toISOString());
    await record(unassigned, profile.id, 404, otherPool.id);
    await record(otherBooking, profile.id, 201, otherPool.id);
    await runtime.db.prepare("UPDATE bookings SET current_occurrence_id = NULL WHERE id = ?").bind(otherBooking).run();
    const otherReport = await json(`${reportPath}/${otherPool.id}?days=7`);
    const otherDetail = await json(`${reportPath}/${otherPool.id}/hosts/${profile.id}/bookings?days=7&asOf=${otherReport.asOf}`);
    assert.equal(otherReport.total, 1);
    assert.deepEqual(otherDetail.bookings.map(row => [row.id, row.startAt]), [[otherBooking, null]], "every assignment drills through even when its booking has no current occurrence");
    await record(ada, profile.id);
    await record(beau, profile.id);
    await record(cy, detachedHost.id);
    await record(dia, detachedHost.id);
    await record(outside, detachedHost.id);
    await record(ada, profile.id, 200);
    await record(ada, detachedHost.id, 409);
    await record(unassigned, profile.id, 404, ulid());
    await record(unassigned, ulid(), 404);

    const report = days => json(`${reportPath}/${pool.id}?days=${days}`);
    const values = result => hosts.map(({ hostId }) => {
      const row = result.hosts.find(entry => entry.hostId === hostId);
      return [row.assignedCount, row.targetShare, row.targetCount, row.shortfall];
    });
    const week = await report(7);
    assert.deepEqual(values(week), [[2, 0.25, 0.5, -1.5], [0, 0.75, 1.5, 1.5]]);
    assert.deepEqual(values(await report(30)), [[2, 0.25, 0.75, -1.25], [1, 0.75, 2.25, 1.25]]);
    const quarter = await report(90);
    assert.deepEqual(values(quarter), [[2, 0.25, 1, -1], [2, 0.75, 3, 1]]);
    assert.match(quarter.definition, /booking creation time/);
    assert.equal(quarter.total, 4);

    const drill = (result, hostId, extra = {}) => json(`${reportPath}/${pool.id}/hosts/${hostId}/bookings?${new URLSearchParams({
      days: result.days, asOf: result.asOf, ...extra,
    })}`);
    const recent = await drill(week, profile.id);
    assert.deepEqual(recent.bookings.map(row => [row.id, row.state]), [[ada, "confirmed"], [beau, "cancelled"]]);
    assert.deepEqual((await drill(week, profile.id, { offset: 1, limit: 1 })).bookings.map(row => row.id), [beau]);
    assert.deepEqual((await drill(week, detachedHost.id)).bookings, []);
    assert.deepEqual((await drill(quarter, detachedHost.id)).bookings.map(row => row.id), [cy, dia]);
    await json(`${reportPath}/${pool.id}?days=14`, 400);
    assert.equal((await runtime.api(`${reportPath}/${pool.id}?days=7`, { headers: { cookie: "" } })).status, 401);
    assert.equal((await runtime.api(`${reportPath}/${pool.id}?days=7`, { headers: { cookie: member.cookie } })).status, 403);
    assert.equal((await adminCall("/api/app/operators")).status, 403);

    assert.deepEqual(await json(`${reportPath}/bookings/${ada}`), recent.bookings[0]);
    await json(`${reportPath}/bookings/${unassigned}`, 404);
    assert.equal((await adminCall(`/api/app/bookings/${ada}`)).status, 403);

    const original = await runtime.data(`/api/app/bookings/${ada}`);
    assert.equal(original.history.length, 1);
    const resetPath = `${reportPath}/${pool.id}/reset`;
    assert.equal((await runtime.api(resetPath, {
      method: "POST", headers: { cookie: member.cookie, "content-type": "application/json" },
      body: JSON.stringify({ previousResetId: null }),
    })).status, 403);
    assert.deepEqual(await json(auditPath), { entries: [] });

    const attempts = await Promise.all([0, 1].map(() => adminCall(resetPath, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ previousResetId: null }),
    })));
    assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
    const reset = await attempts.find(response => response.status === 201).json();
    assert.deepEqual((await json(auditPath)).entries, [{
      id: reset.id, action: "round_robin_window_reset", poolId: pool.id, actorId: admin.id, at: reset.at,
    }]);
    const separateInstall = await bookingRuntime();
    try {
      assert.equal((await separateInstall.api(reportPath, { headers: { cookie: admin.cookie } })).status, 401);
      assert.deepEqual(await separateInstall.data(reportPath), { pools: [] });
      await separateInstall.data(`${reportPath}/${pool.id}?days=7`, undefined, 404);
      await separateInstall.data(`${reportPath}/bookings/${ada}`, undefined, 404);
      await separateInstall.data(resetPath, { previousResetId: null }, 409);
      assert.deepEqual(await separateInstall.data(auditPath), { entries: [] });
    } finally {
      await separateInstall.close();
    }
    for (const days of [7, 30, 90]) {
      const fresh = await report(days);
      assert.deepEqual(fresh.reset, reset);
      assert.deepEqual(values(fresh), [[0, 0.25, 0, 0], [0, 0.75, 0, 0]]);
    }
    assert.deepEqual(await runtime.data(`/api/app/bookings/${ada}`), original);
    assert.equal((await json(`${reportPath}/${otherPool.id}?days=7`)).total, 1);
    assert.deepEqual((await drill(week, profile.id)).bookings.map(row => row.id), [ada, beau]);

    // Ingesting an old assignment after the reset must not move it into the new window.
    await record(unassigned, detachedHost.id);
    assert.equal((await report(90)).total, 0);
    assert.deepEqual((await drill(week, detachedHost.id)).bookings, [], "a late record does not change a previous report's drill-through");
    const next = await seedBooking(runtime.db, event, "Next", new Date(Date.parse(reset.at) + 1).toISOString());
    await record(next, detachedHost.id);
    const fresh = await report(7);
    assert.deepEqual(values(fresh), [[0, 0.25, 0.25, 0.25], [1, 0.75, 0.75, -0.25]]);
    assert.deepEqual((await drill(fresh, detachedHost.id)).bookings.map(row => row.id), [next]);
    await runtime.data(`/api/app/bookings/${next}`, undefined, 202, "DELETE");
    assert.equal((await report(7)).total, 0);
    await json(`${reportPath}/bookings/${next}`, 404);

    const removed = await runtime.api(`/api/app/operators/${admin.id}/remove`, { method: "POST" });
    assert.equal(removed.status, 204);
    assert.deepEqual((await runtime.data(auditPath)).entries, [{
      id: reset.id, action: "round_robin_window_reset", poolId: pool.id, actorId: null, at: reset.at,
    }]);
  } finally {
    await runtime.close();
  }
});

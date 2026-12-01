import assert from "node:assert/strict";
import { build } from "esbuild";
import { confirmAuthLink } from "./auth-client.mjs";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";

const schedules = "/api/app/reports/schedules";
const ownerEmail = "operator@dial.test";
const memberEmail = "member@dial.test";
const memberId = "01K00000000000000000000001";
const unselectedEmail = "unselected@dial.test";
const weeklySubject = "Weekly scheduling report";
const monthlySubject = "Monthly scheduling report";

contract("REPORT-003", "owners schedule filtered weekly and monthly summaries to selected active workspace members", async () => {
  const runtime = await bookingRuntime({ developmentMail: true });
  try {
    const setup = await runtime.data("/__fixtures/setup", {});
    const profile = await runtime.data("/api/app/profile");
    await runtime.data("/api/app/profile", {
      handle: profile.handle, name: profile.name, title: profile.title, biography: profile.biography,
      timezone: "America/New_York",
      focusAreas: profile.focusAreas.map(({ label }) => ({ label })),
      socialProof: profile.socialProof.map(({ quote, attribution }) => ({ quote, attribution })),
    }, 200, "PATCH");
    const intro = await runtime.data(`/api/app/event-types/${setup.eventId}`);
    const deep = await runtime.data("/api/app/event-types", {
      slug: "deep-dive", title: "Deep dive", description: "A long working session.", durationMinutes: 60, color: "#176b5a",
      locationType: "fixed_link", locationLabel: "Video room", locationValue: "https://meet.example.test/room",
      listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 60, minimumNoticeMinutes: 0,
      bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [], availability: [],
    }, 201);
    const operator = (await runtime.data("/api/app/session")).operator;
    await runtime.data("/__fixtures/report-month", { operatorId: operator.id, events: { intro, deep } });
    await runtime.db.batch([
      runtime.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES (?,?,'Report recipient','member','active',?)")
        .bind(memberId, memberEmail, Date.now()),
      runtime.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES ('unselected',?,'Another recipient','owner','active',?)")
        .bind(unselectedEmail, Date.now()),
      runtime.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES ('pending-member','pending@dial.test','Pending recipient','owner','invited',?)")
        .bind(Date.now()),
    ]);
    await runtime.data("/api/auth/magic-links", { email: memberEmail }, 202);
    const captured = async (subject) => (await runtime.db.prepare("SELECT message FROM rer_mail_development_outbox ORDER BY sequence")
      .all()).results.map(row => JSON.parse(row.message)).filter(message => subject ? message.subject === subject : message.to.includes(memberEmail));
    const [signIn] = await captured();
    const link = signIn?.text.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0];
    assert.ok(link, "the member has a native sign-in link");
    const signedIn = await confirmAuthLink(link);
    assert.equal(signedIn.status, 303);
    const memberCookie = signedIn.headers.get("set-cookie").split(";")[0];
    const setClock = value => runtime.data("/wire/control", { name: "report-schedule-clock", value });
    const cron = (now, enqueueOnly = false) => runtime.data("/__fixtures/report-cron", { now, enqueueOnly });
    const listed = await runtime.data(schedules);
    assert.deepEqual(listed.schedules, []);
    assert.deepEqual(listed.members.map(member => member.email).sort(), [memberEmail, ownerEmail, unselectedEmail].sort());

    await setClock("2026-03-04T17:00:00.000Z");
    const selection = { cadence: "weekly", recipientIds: [operator.id, memberId], eventTypeId: deep.id };
    const attemptAs = (cookie) => runtime.api(schedules, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(selection) });
    assert.equal((await attemptAs("")).status, 401);
    const denied = await attemptAs(memberCookie);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, "role_forbidden");
    for (const invalid of [
      { ...selection, cadence: "daily" },
      { ...selection, recipientIds: [] },
      { ...selection, recipientIds: [memberId, memberId] },
      { ...selection, recipientIds: ["outside-this-workspace"] },
      { ...selection, recipientIds: ["pending-member"] },
      { ...selection, eventTypeId: "01K00000000000000000000999" },
    ]) await runtime.data(schedules, invalid, 400);
    assert.deepEqual((await runtime.data(schedules)).schedules, []);

    const weekly = await runtime.data(schedules, selection, 201);
    const monthly = await runtime.data(schedules, { cadence: "monthly", recipientIds: [memberId] }, 201);
    const saved = (await runtime.data(schedules)).schedules;
    const weeklySaved = saved.find(schedule => schedule.id === weekly.id);
    assert.equal(weeklySaved.nextOn, "2026-03-09");
    assert.equal(weeklySaved.eventTypeTitle, "Deep dive");
    assert.deepEqual(weeklySaved.recipients.map(recipient => recipient.email).sort(), [memberEmail, ownerEmail].sort());
    assert.equal(saved.find(schedule => schedule.id === monthly.id).nextOn, "2026-04-01");

    // New York moves its clock forward on 8 March. Monday starts at 04:00 UTC.
    await cron("2026-03-09T03:59:00.000Z");
    assert.deepEqual(await captured(weeklySubject), []);
    assert.deepEqual(await captured(monthlySubject), []);
    await cron("2026-03-09T04:00:00.000Z");
    await cron("2026-03-09T04:00:00.000Z");
    await cron("2026-03-09T04:01:00.000Z");
    const weeklyMail = await captured(weeklySubject);
    assert.deepEqual(weeklyMail.map(message => message.to[0]).sort(), [memberEmail, ownerEmail].sort());
    assert.equal(new Set(weeklyMail.map(message => message.deliveryId)).size, 2);
    for (const { text } of weeklyMail) {
      // Eli is the only Deep dive created or moved this week. Several Intro bookings also fall in the period.
      assert.match(text, /2026-03-02 through 2026-03-08 \(America\/New_York\)/);
      assert.match(text, /Event type: Deep dive\n/);
      assert.match(text, /^Bookings created: 1$/m);
      assert.match(text, /^Bookings rescheduled: 1$/m);
      assert.match(text, /^Bookings cancelled: 0$/m);
      assert.doesNotMatch(text, /@report\.test|\/manage\/|token=/);
      const open = new URL(text.split("Open the scheduling report (workspace owners): ")[1]);
      assert.equal(open.pathname, "/app/bookings");
      assert.deepEqual(Object.fromEntries(open.searchParams), { view: "report", from: "2026-03-02", to: "2026-03-08", eventTypeId: deep.id });
    }
    assert.equal(weeklyMail[0].text, weeklyMail[1].text);

    await setClock("2026-03-10T12:00:00.000Z");
    const disabling = `${schedules}/${weekly.id}/disable`;
    assert.equal((await runtime.api(disabling, { method: "POST", headers: { cookie: memberCookie } })).status, 403);
    assert.equal((await runtime.api(disabling, { method: "POST" })).status, 204);
    assert.ok((await runtime.data(schedules)).schedules.find(schedule => schedule.id === weekly.id).disabledAt);
    await cron("2026-03-16T04:01:00.000Z");
    assert.deepEqual(await captured(weeklySubject), weeklyMail, "disabling stops the next weekly summary");

    await cron("2026-04-01T03:59:00.000Z");
    assert.deepEqual(await captured(monthlySubject), []);
    await cron("2026-04-01T04:07:00.000Z");
    await cron("2026-04-01T04:08:00.000Z");
    const [march, duplicate] = await captured(monthlySubject);
    assert.ok(march);
    assert.equal(duplicate, undefined);
    assert.deepEqual(march.to, [memberEmail]);
    assert.match(march.text, /2026-03-01 through 2026-03-31 \(America\/New_York\)/);
    assert.match(march.text, /Event type: All event types\n/);
    assert.match(march.text, /^Bookings created: 19$/m);
    assert.match(march.text, /^Bookings rescheduled: 2$/m);
    assert.match(march.text, /^Bookings cancelled: 4$/m);
    assert.match(march.text, /\$170\.00/);

    await cron("2026-05-01T04:00:00.000Z", true);
    await setClock("2026-05-01T04:00:00.000Z");
    assert.equal((await runtime.api(`${schedules}/${monthly.id}/disable`, { method: "POST" })).status, 204);
    await cron("2026-05-01T04:01:00.000Z");
    assert.deepEqual(await captured(monthlySubject), [march], "disabling also stops a report already enqueued");
    const deliveries = (await runtime.db.prepare("SELECT state, last_error_code AS error FROM delivery_outbox WHERE idempotency_key LIKE 'report:%' ORDER BY state")
      .all()).results;
    assert.deepEqual(deliveries, [{ state: "failed", error: "report_schedule_inactive" }, ...Array.from({ length: 3 }, () => ({ state: "succeeded", error: null }))]);

    assert.equal((await runtime.api(`/api/app/operators/${memberId}/remove`, { method: "POST" })).status, 204);
    const afterRemoval = await runtime.data(schedules);
    assert.ok(afterRemoval.members.every(member => member.id !== memberId));
    assert.ok(afterRemoval.schedules.every(schedule => schedule.recipients.every(recipient => recipient.id !== memberId)));
    const removedSelections = await runtime.db.prepare("SELECT id FROM report_schedule_recipients WHERE operator_id = ?").bind(memberId).all();
    assert.deepEqual(removedSelections.results, [], "erasing a member also erases their recipient selections");

    // An older schedule whose cursor write fails must not starve a later one.
    await setClock("2026-05-04T12:00:00.000Z");
    const invalid = await runtime.data(schedules, { cadence: "weekly", recipientIds: [operator.id] }, 201);
    await setClock("2026-05-11T12:00:00.000Z");
    const healthy = await runtime.data(schedules, { cadence: "weekly", recipientIds: [operator.id] }, 201);
    await runtime.db.prepare(`CREATE TRIGGER fixture_report_cursor_failure BEFORE UPDATE OF next_on ON report_schedules
      WHEN OLD.id = '${invalid.id}' BEGIN SELECT RAISE(ABORT, 'fixture_report_cursor_failure'); END`).run();
    const failedTick = await runtime.api("/__fixtures/report-cron", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: "2026-05-18T04:00:00.000Z" }),
    });
    assert.equal(failedTick.status, 500, "Cron reports the failed dispatch");
    const due = (await runtime.data(schedules)).schedules;
    assert.equal(due.find(schedule => schedule.id === invalid.id).nextOn, "2026-05-11");
    assert.equal(due.find(schedule => schedule.id === healthy.id).nextOn, "2026-05-25");
    const dispatches = await runtime.db.prepare("SELECT idempotency_key AS key FROM delivery_outbox WHERE idempotency_key LIKE ? OR idempotency_key LIKE ?")
      .bind(`report:${invalid.id}:%`, `report:${healthy.id}:%`).all();
    assert.deepEqual(dispatches.results, [{ key: `report:${healthy.id}:2026-05-18:${operator.id}` }], "the failed period rolls back its mail while the other dispatch commits");
  } finally {
    await runtime.close();
  }
});

contract("REPORT-003", "report disable paths with encoded segments use the operator notification gate", async () => {
  const compiled = await build({ entryPoints: ["src/core/platform/operator-notification-boundary.ts"], bundle: true, write: false, platform: "node", format: "esm" });
  const { isOperatorNotificationMutation } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
  const app = "https://dial.test";
  const disable = `${app}${schedules}/${memberId}/disable`;
  for (const url of [disable, disable.replace("/disable", "/%64isable"), disable.replace("/reports/", "/%72eports/")]) {
    assert.equal(isOperatorNotificationMutation(new Request(url, { method: "POST" })), true);
  }
  assert.equal(isOperatorNotificationMutation(new Request(disable)), false);
  assert.equal(isOperatorNotificationMutation(new Request(`${app}${schedules}`, { method: "POST" })), false);
});

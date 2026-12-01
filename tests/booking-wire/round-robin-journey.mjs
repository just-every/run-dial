import assert from "node:assert/strict";
import { build } from "esbuild";

const everyDay = (...ranges) => Array.from({ length: 7 }, (_, weekday) =>
  ranges.map(([startMinute, endMinute]) => ({ weekday, startMinute, endMinute }))).flat();

export async function roundRobinJourney({ call, data, future, state, checks }) {
  const documentSeed = await build({
    entryPoints: [new URL("../../src/core/features/public-booking/ui/document-seeds.ts", import.meta.url).pathname],
    bundle: true, format: "esm", platform: "node", write: false,
  });
  const source = Buffer.from(documentSeed.outputFiles[0].text).toString("base64");
  const { seedEvent } = await import(`data:text/javascript;base64,${source}`);
  const origin = process.env.DIAL_REVIEW_ORIGIN;
  const start = time => `${future}T${time}:00.000Z`;
  async function publicRequest(path, body, status = 200) {
    const response = await fetch(origin + path, body === undefined ? {} : {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, `Public request to ${path.split("?")[0].replace(/\/manage\/[^/]+/u, "/manage/[redacted]")} (${result.error?.code ?? "no error code"})`);
    return result;
  }
  const host = (handle, name, timezone, windows) => ({ handle, name, title: "Host", biography: "Consultation host", timezone, windows });
  const anchor = await data("/api/app/calendar-free-hosts", host("pool-anchor", "Host Alex", "UTC", everyDay([540, 660])), 201);
  const eastern = "America/New_York";
  const easternHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: eastern, hour: "2-digit", hourCycle: "h23" }).format(new Date(start("09:00"))));
  const local = minute => easternHour * 60 + minute - 540;
  const second = await data("/api/app/calendar-free-hosts", host("pool-second", "Host Bailey", eastern, everyDay([local(540), local(600)], [local(630), local(720)])), 201);
  const members = [{ hostId: anchor.id, priority: "top" }, { hostId: second.id, priority: "low" }];
  const common = {
    title: "Team consultation", description: "Choose a time with the team.", durationMinutes: 30, durationOptionsMinutes: [30, 60],
    color: "#176b5a", locationType: "fixed_link", locationLabel: "Video call", locationValue: "https://meet.example.test/team",
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0,
    bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null,
    questions: [], calendarFreeHostId: anchor.id,
  };
  const event = await data("/api/app/event-types", { ...common, slug: "team-consultation" }, 201);
  const settingsPath = `/api/app/event-types/${event.id}/round-robin`;
  const settings = { mode: "availability", hosts: members };
  assert.equal((await fetch(origin + settingsPath, { method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ settings }) })).status, 401);
  await call(settingsPath, { settings: { ...settings, hosts: [members[0], members[0]] } }, 400, "PUT");
  const missing = await data(settingsPath, { settings: { ...settings, hosts: [members[0], { ...members[1], hostId: "0".repeat(26) }] } }, 409, "PUT");
  assert.equal(missing.error.code, "round_robin_configuration");
  const saved = await data(settingsPath, { settings }, 200, "PUT");
  assert.equal(saved.settings.hosts[1].weight, 1);
  await data(`/api/app/event-types/${event.id}/publish`, {});

  const page = `/book/${anchor.handle}/${event.slug}`, path = `/api/public${page}`;
  assert.equal((await fetch(origin + page)).status, 200);
  assert.equal((await fetch(origin + `/book/${second.handle}/${event.slug}`)).status, 404);
  const publicEvent = await publicRequest(`/api/public/events/${anchor.handle}/${event.slug}`);
  assert.equal(publicEvent.eventType.roundRobin, true);
  assert.equal(seedEvent(publicEvent, anchor.handle, event.slug)?.eventType.roundRobin, true, "the public page retains the pool marker");
  assert.ok(!JSON.stringify(publicEvent).includes(second.id), "pool membership is private");
  const availability = durationMinutes => publicRequest(`${path}/availability?week=${future}&durationMinutes=${durationMinutes}`);
  const times = (response, date = future) => response.slots.filter(slot => slot.startAt.startsWith(date)).map(slot => slot.startAt);
  assert.deepEqual(times(await availability(30)), ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"].map(start));
  assert.deepEqual(times(await availability(60)), ["09:00", "09:30", "10:00", "10:30", "11:00"].map(start));

  const select = (time, durationMinutes, status = 201) => publicRequest(`${path}/selection`, { startAt: start(time), inviteeTimezone: "UTC", durationMinutes }, status);
  const payload = (selection, email) => ({
    nonce: selection.nonce, startAt: selection.selection.startAt, inviteeTimezone: "UTC",
    name: "Test Invitee", email: `${email}@example.test`, answers: {},
  });
  const confirm = (body, status = 201) => publicRequest(`${path}/confirm`, body, status);
  await select("11:30", 60, 409);
  const priority = await confirm(payload(await select("09:00", 30), "priority"));
  assert.equal(priority.host.name, anchor.name, "top priority wins where both hosts fit");

  const longBody = payload(await select("10:30", 60), "long");
  const long = await confirm(longBody);
  assert.deepEqual(long.host, { name: second.name, timezone: eastern, avatarKey: null });
  assert.deepEqual(long.occurrence, { startAt: start("10:30"), endAt: start("11:30"), sequence: 0 });
  assert.equal(long.calendarState, "not_required");
  const detail = await data(`/api/app/bookings/${long.bookingReference}`);
  assert.equal(detail.assignedHostName, second.name);
  assert.match(detail.history.find(entry => entry.action === "created").reason, /Optimize for availability\. Best-ranked available host: low priority, 1 weight, 0 assignments/);
  assert.deepEqual(await confirm(longBody, 200), long, "replay keeps the assigned host");
  const longToken = new URL(long.manageUrl).pathname.split("/").at(-1);
  assert.equal((await fetch(origin + `${page}/confirmed?token=${longToken}`)).status, 200);
  assert.equal((await fetch(origin + `/book/${second.handle}/${event.slug}/confirmed?token=${longToken}`)).status, 404);
  assert.deepEqual((await publicRequest(`/api/public/manage/${longToken}`)).host, long.host);
  const forReschedule = await publicRequest(`/api/public/manage/${longToken}/reschedule/availability?week=${future}`);
  assert.ok(!times(forReschedule).includes(start("10:00")), "rescheduling stays with the assigned host's hours");

  // 09:30 is free for both hosts. Distinct nonces exercise competing D1 batches.
  const bodies = await Promise.all(Array.from({ length: 10 }, async (_, index) => payload(await select("09:30", 30), `competing-${index}`)));
  const results = await Promise.all(bodies.map(body => fetch(origin + path + "/confirm", {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  }).then(async response => ({ status: response.status, body: await response.json() }))));
  const winners = results.filter(result => result.status === 201).map(result => result.body);
  assert.deepEqual(winners.map(winner => winner.host.name).sort(), [anchor.name, second.name].sort());
  for (const loser of results.filter(result => result.status !== 201)) {
    assert.equal(loser.status, 409);
    assert.equal(loser.body.error.code, "slot_taken");
  }
  const rows = await state();
  const assigned = winners.map(winner => rows.bookings.find(booking => booking.id === winner.bookingReference));
  assert.deepEqual(assigned.map(booking => booking.calendar_free_host_id).sort(), [anchor.id, second.id].sort());
  assert.ok(rows.bookings.filter(booking => booking.event_type_id === event.id).length === 4);
  assert.ok(!rows.delivery_outbox.some(job => job.kind === "calendar_upsert" && rows.bookings.some(booking => booking.event_type_id === event.id && booking.id === job.booking_id)));
  const notices = rows.delivery_outbox.filter(job => job.booking_id === long.bookingReference && ["mail_send", "reminder"].includes(job.kind));
  assert.ok(notices.some(job => job.kind === "mail_send"), "the invitee is sent a confirmation");
  assert.ok(notices.every(job => JSON.parse(job.payload_json).recipientRole === "invitee"), "operators do not receive pooled booking details by default");

  const limitsPath = `/api/app/booking-limits/${event.id}`;
  const limits = await data(limitsPath);
  await data(limitsPath, { ...limits, dayCount: 4 }, 200, "PUT");
  assert.deepEqual(times(await availability(30)), [], "the event cap counts bookings across the whole pool");
  await data(limitsPath, limits, 200, "PUT");

  // The counts are tied at two. A higher target weight puts Bailey behind
  // her share, so Alex-only 10:00 disappears even though Alex is free.
  await data(settingsPath, { settings: { mode: "equal_distribution", hosts: [members[0], { ...members[1], weight: 2 }] } }, 200, "PUT");
  const balanced = times(await availability(30));
  assert.ok(!balanced.includes(start("10:00")));
  assert.ok(balanced.includes(start("11:30")));
  await select("10:00", 30, 409);

  // Hours can change after the nonce is issued. Confirmation must read them again.
  const stale = payload(await select("11:30", 30), "stale");
  await data(`/api/app/calendar-free-hosts/${second.id}`, host(second.handle, second.name, eastern, everyDay([local(540), local(600)])), 200, "PUT");
  assert.equal((await confirm(stale, 409)).error.code, "slot_taken");
  const fresh = await publicRequest(`/api/public/manage/${longToken}/reschedule/availability?week=${future}`);
  const moveTo = fresh.slots.find(slot => !slot.startAt.startsWith(future));
  assert.ok(moveTo, "the assigned host has a later 60-minute time");
  const move = await publicRequest(`/api/public/manage/${longToken}/reschedule/selection`, { startAt: moveTo.startAt, inviteeTimezone: "UTC" }, 201);
  const moved = await publicRequest(`/api/public/manage/${longToken}/reschedule`, { nonce: move.nonce, startAt: moveTo.startAt, inviteeTimezone: "UTC" });
  assert.deepEqual(moved.host, long.host);
  assert.equal(moved.occurrence.startAt, moveTo.startAt);
  assert.ok((await state()).delivery_outbox.filter(job => job.booking_id === long.bookingReference && ["mail_send", "reminder"].includes(job.kind))
    .every(job => JSON.parse(job.payload_json).recipientRole === "invitee"), "rescheduling also keeps mail within the booking's recipients");
  checks.push("TEAM-003: owner pool configuration, sessionless duration-aware pooled availability, priority and weighted distribution, concurrent atomic assignment, assigned-host receipt and stale hours.");
}

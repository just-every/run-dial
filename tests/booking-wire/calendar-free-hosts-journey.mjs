import assert from "node:assert/strict";
import { recipient, textBody, wireMail } from "./mail-contracts.mjs";
import { webhookReceiver } from "./webhook-receiver.mjs";
import { pollInput, pollLinks } from "../polls/fixture.mjs";

const everyDay = (startMinute, endMinute) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute, endMinute }));

export async function calendarFreeHostsJourney(harness) {
  const receiver = await webhookReceiver();
  try {
    await runCalendarFreeHosts(harness, receiver);
  } finally {
    await receiver.close();
  }
}

async function runCalendarFreeHosts({ call, data, future, state, deliver, checks }, receiver) {
  const primary = { handle: "dial-host", name: "Dial Host", title: "Host", biography: "Primary scheduler", timezone: "UTC", focusAreas: [], socialProof: [] };
  await data("/api/app/profile", primary, 200, "PATCH");
  const host = { handle: "west-coast", name: "West Coast Host", title: "Advisor", biography: "West coast scheduler", timezone: "America/Los_Angeles", windows: everyDay(360, 480) };
  const origin = process.env.DIAL_REVIEW_ORIGIN;
  const anonymous = await fetch(origin + "/api/app/calendar-free-hosts", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(host) });
  assert.equal(anonymous.status, 401);
  await anonymous.arrayBuffer();
  assert.equal((await data("/api/app/calendar-free-hosts", { ...host, handle: primary.handle }, 409)).error.code, "host_handle_taken");
  const secondary = await data("/api/app/calendar-free-hosts", host, 201);
  const primaryProfile = await data("/api/app/profile");
  assert.equal((await data("/api/app/profile", { ...primary, handle: host.handle }, 409, "PATCH")).error.code, "host_handle_taken");

  const create = async (slug, options) => {
    const event = await data("/api/app/event-types", {
      slug, title: slug, description: "A calendar-free appointment.", durationMinutes: 30, color: "#176b5a",
      locationType: "fixed_link", locationLabel: "Video call", locationValue: "https://meet.example.test/consult",
      listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0,
      bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [], ...options,
    }, 201);
    await data(`/api/app/event-types/${event.id}/publish`, {});
    return event;
  };
  // A starts earlier, but its final hour overlaps B's 06:00–08:00 local morning.
  const morningUtc = new Date(`${future}T13:00:00.000Z`);
  const shiftHours = Number(new Intl.DateTimeFormat("en-GB", { timeZone: host.timezone, hour: "2-digit", hourCycle: "h23" }).format(morningUtc));
  const firstCommonStart = (13 + 6 - shiftHours) * 60;
  const a = await create("first-host-consult", { availability: everyDay(firstCommonStart - 60, firstCommonStart + 60) });
  const b = await create("second-host-consult", { calendarFreeHostId: secondary.id, alternativeRequestsEnabled: true });
  const bOther = await create("second-host-follow-up", { calendarFreeHostId: secondary.id });
  assert.deepEqual(b.availability, host.windows);

  const pathFor = (handle, event) => `/book/${handle}/${event.slug}`;
  const aPage = pathFor(primary.handle, a), bPage = pathFor(host.handle, b), bOtherPage = pathFor(host.handle, bOther);
  const availability = async page => data(`/api/public${page}/availability?week=${future}`);
  const listed = async handle => data(`/api/public/profiles/${handle}`);
  const aProfile = await listed(primary.handle), bProfile = await listed(host.handle);
  assert.equal(aProfile.profile.timezone, "UTC");
  assert.equal(bProfile.profile.timezone, host.timezone);
  assert.equal(bProfile.profile.name, host.name);
  assert.ok(aProfile.eventTypes.some(event => event.slug === a.slug));
  assert.ok(!aProfile.eventTypes.some(event => event.slug === b.slug));
  assert.deepEqual(bProfile.eventTypes.map(event => event.slug).sort(), [b.slug, bOther.slug].sort());
  assert.equal((await data("/api/app/host-setup")).links.find(link => link.eventTypeId === b.id).url, origin + bPage);
  assert.equal((await data(`/api/public/events/${host.handle}/${b.slug}`)).profile.name, host.name);
  await call(`/api/public/events/${primary.handle}/${b.slug}`, undefined, 404);
  await call(`/api/public/events/${host.handle}/${a.slug}`, undefined, 404);
  await call(`/api/public${pathFor(primary.handle, b)}/availability?week=${future}`, undefined, 404);

  const startAt = new Date(Date.parse(`${future}T00:00:00.000Z`) + firstCommonStart * 60_000).toISOString();
  // A connected primary calendar may suppress the time only on the primary page.
  await data("/wire/event", { id: "primary-calendar-conflict", payload: {
    id: "primary-calendar-conflict", status: "confirmed", transparency: "opaque",
    start: { dateTime: startAt }, end: { dateTime: new Date(Date.parse(startAt) + 1800_000).toISOString() },
  } });
  await call("/__fixtures/calendar-cache-expired", undefined, 204);
  assert.equal((await availability(aPage)).slots.some(slot => slot.startAt === startAt), false);
  assert.equal((await availability(bPage)).slots.some(slot => slot.startAt === startAt), true);
  await data("/wire/event", { id: "primary-calendar-conflict", remove: true });
  await call("/api/app/calendar/connection", undefined, 204, "DELETE");
  const aBefore = await availability(aPage), bBefore = await availability(bPage);
  assert.equal(bBefore.slots[0].startAt, startAt, "B’s 06:00 starts at the corresponding UTC instant");
  assert.ok(aBefore.slots.some(slot => slot.startAt === startAt));
  assert.equal(aBefore.slots[0].startAt, new Date(Date.parse(startAt) - 3600_000).toISOString());

  const correspondence = `/api/app/event-types/${b.id}/correspondence`;
  const currentMail = await data(correspondence);
  await data(correspondence, { ...currentMail, templates: {
    ...currentMail.templates, reminderSubject: "Reminder from {host name}",
    reminderBody: "You are meeting {host name}.\n{manage link}",
  } }, 200, "PUT");
  const subscribe = (scope, scopeId) => data("/api/app/webhooks", {
    endpoint: `https://receiver.synthetic.test/${scope}`, events: ["booking.created.v1", "routing.submitted.v1", "poll.created.v1", "poll.voted.v1", "poll.closed.v1"], scope, scopeId,
  }, 201);
  const [workspaceWebhook, primaryWebhook] = await Promise.all([subscribe("workspace", null), subscribe("host", primaryProfile.id)]);
  const issueCredential = scope => data("/api/app/api-credentials", {
    name: "Calendar-free host regression", expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    scopes: ["bookings:read", "event-types:manage"], ...scope,
  }, 201);
  const [workspaceCredential, primaryCredential] = await Promise.all([issueCredential({}), issueCredential({ hostId: primaryProfile.id })]);
  const machine = (path, session) => fetch(origin + "/api/v1" + path, { headers: { authorization: "Bearer " + session.secret } });
  assert.equal((await machine(`/event-types/${b.id}`, primaryCredential)).status, 404);
  assert.equal((await machine(`/availability?eventTypeId=${b.id}&week=${future}`, workspaceCredential)).status, 200);
  const hours = await data(`/api/app/hours?eventId=${b.id}`);
  assert.deepEqual(hours.yours.windows, host.windows);
  await call(`/api/app/event-types/${a.id}/hours`, { uses: hours.yours.id }, 404, "PUT");
  assert.ok(!(await data("/api/app/availability-schedules")).some(schedule => schedule.id === hours.yours.id));

  const form = await data("/api/app/routing-forms", {
    title: "Choose your host", questions: [{ key: "host", label: "Host", required: true }],
    rules: [{ id: "west", questionKey: "host", equals: "west", eventTypeId: b.id }], defaultMessage: "Contact the workspace",
  }, 201);
  const routing = await data(`/api/public/routing/${form.id}`);
  const routed = await data(`/api/public/routing/${form.id}/submit`, { nonce: routing.capability.nonce, answers: { host: "west" } }, 201);
  assert.equal(routed.bookingPath, bPage);
  const poll = await data("/api/app/polls", pollInput(b, bBefore.slots, [{ name: "Poll invitee", email: "poll-guest@example.test" }]), 201);
  const pollDetails = await data(`/api/app/polls/${poll.id}`);
  const [pollLink] = pollLinks((await state()).delivery_outbox, poll.id);
  await data(`/api/public/polls/${poll.id}/votes`, {
    token: pollLink.token, votes: pollDetails.candidates.map(candidate => ({ candidateId: candidate.id, choice: "yes" })),
  });
  await data(`/api/app/polls/${poll.id}/close`, {});

  const selection = page => data(`/api/public${page}/selection`, { startAt, inviteeTimezone: "UTC" }, 201);
  const payload = (selected, name) => ({ nonce: selected.nonce, startAt, inviteeTimezone: "UTC", name, email: `${name}@example.test`, answers: {} });
  const [selected, competing, shared] = await Promise.all([selection(bPage), selection(bOtherPage), selection(aPage)]);
  const bPayload = payload(selected, "first-guest");
  await call(`/api/public${pathFor(primary.handle, b)}/confirm`, bPayload, 404);
  const receipt = await data(`/api/public${bPage}/confirm`, bPayload, 201);
  assert.deepEqual(receipt.host, { name: host.name, timezone: host.timezone, avatarKey: null });
  assert.equal(receipt.calendarState, "not_required");
  assert.equal((await availability(bOtherPage)).slots.some(slot => slot.startAt === startAt), false);
  assert.deepEqual(await availability(aPage), aBefore);
  await call(`/api/public${bOtherPage}/confirm`, payload(competing, "same-host-guest"), 409);

  const sameTime = await data(`/api/public${aPage}/confirm`, payload(shared, "other-host-guest"), 201);
  assert.equal(sameTime.occurrence.startAt, receipt.occurrence.startAt);
  assert.equal(sameTime.calendarState, "not_required");
  const token = new URL(receipt.manageUrl).pathname.split("/").at(-1);
  const manage = `/api/public/manage/${token}`;
  assert.deepEqual((await data(manage)).host, receipt.host);
  await call(`/api/public${pathFor(primary.handle, b)}/confirm`, bPayload, 404);
  const rows = await state();
  const guestBookings = rows.bookings.filter(booking => [receipt.bookingReference, sameTime.bookingReference].includes(booking.id));
  assert.deepEqual(guestBookings.map(booking => booking.calendar_free_host_id).sort(), [secondary.id, null].sort());
  assert.ok(!rows.delivery_outbox.some(job => job.kind === "calendar_upsert" && guestBookings.some(booking => booking.id === job.booking_id)));

  assert.equal((await machine(`/bookings/${receipt.bookingReference}`, primaryCredential)).status, 404);
  assert.equal((await machine(`/bookings/${receipt.bookingReference}`, workspaceCredential)).status, 200);
  const scopedBookings = await (await machine("/bookings", primaryCredential)).json();
  assert.deepEqual(scopedBookings.data.map(booking => booking.id), [sameTime.bookingReference]);
  const deliveriesFor = id => rows.webhook_deliveries.filter(row => row.booking_id === id).map(row => row.subscription_id).sort();
  assert.deepEqual(deliveriesFor(receipt.bookingReference), [workspaceWebhook.id]);
  assert.deepEqual(deliveriesFor(sameTime.bookingReference), [workspaceWebhook.id, primaryWebhook.id].sort());
  await data("/__fixtures/webhooks/process", {});
  const receivedFor = id => receiver.captures.filter(capture => JSON.parse(capture.body).data.bookingId === id).map(capture => capture.path).sort();
  assert.deepEqual(receivedFor(receipt.bookingReference), ["/workspace"]);
  assert.deepEqual(receivedFor(sameTime.bookingReference), ["/host", "/workspace"]);

  const eventNotifications = receiver.captures.filter(capture => {
    const fact = JSON.parse(capture.body);
    return fact.data.submissionId === routed.submissionId || fact.data.pollId === poll.id;
  });
  assert.deepEqual(eventNotifications.map(capture => JSON.parse(capture.body).type).sort(),
    ["poll.closed.v1", "poll.created.v1", "poll.voted.v1", "routing.submitted.v1"]);
  assert.ok(eventNotifications.every(capture => capture.path === "/workspace"));

  const requestPath = `/api/public/events/${host.handle}/${b.slug}/request`;
  const request = { inviteeName: "Another guest", inviteeEmail: "request-guest@example.test", inviteeTimezone: "UTC",
    windows: [{ date: future, startMinute: 720, endMinute: 780 }] };
  const review = await data(requestPath + "/review", request, 201);
  assert.equal(review.request.hostName, host.name);
  await data(requestPath + "?" + new URLSearchParams({ nonce: review.nonce }), request, 201);
  const requestRecord = (await data("/api/app/availability-requests")).find(record => record.eventTypeId === b.id);
  assert.equal(requestRecord.hostTimezone, host.timezone);
  await data(`/api/app/availability-requests/${requestRecord.id}/state`, { state: "closed" });

  const reminder = rows.delivery_outbox.find(row => row.booking_id === receipt.bookingReference && row.kind === "reminder"
    && JSON.parse(row.payload_json).recipientRole === "invitee");
  assert.ok(reminder);
  await call("/__fixtures/due", { id: reminder.id }, 204);
  await deliver();
  const sent = wireMail(await state());
  const reminderMail = sent.find(mail => mail.subject.startsWith("Reminder from ") && recipient(mail).includes(bPayload.email));
  assert.equal(reminderMail?.subject, `Reminder from ${host.name}`);
  assert.match(textBody(reminderMail), /You are meeting West Coast Host/);
  assert.ok(sent.some(mail => recipient(mail).includes(request.inviteeEmail) && mail.subject === `Update on your time request for ${b.title}` && textBody(mail).includes(host.name)));

  await data(`${manage}/cancel`, {});
  assert.equal((await availability(bOtherPage)).slots.some(slot => slot.startAt === startAt), true);
  assert.equal((await availability(aPage)).slots.some(slot => slot.startAt === startAt), false);
  const aAfter = await availability(aPage);
  await data(`/api/app/calendar-free-hosts/${secondary.id}`, { ...host, windows: everyDay(480, 540) }, 200, "PUT");
  assert.deepEqual(await availability(aPage), aAfter);
  for (const page of [bPage, bOtherPage]) {
    const response = await availability(page);
    assert.equal(response.slots[0].startAt, new Date(Date.parse(startAt) + 7200_000).toISOString());
  }
  checks.push("TEAM-001: owner-created calendar-free host, separate public profiles and local hours, crossed routes refused, same-host conflict, cross-host concurrent times, primary calendar, API and webhook authority, reminders, requests, cancellation and weekly hours isolated.");
}

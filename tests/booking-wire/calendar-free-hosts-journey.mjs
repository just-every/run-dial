import assert from "node:assert/strict";

const everyDay = (startMinute, endMinute) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute, endMinute }));

export async function calendarFreeHostsJourney({ call, data, future, state, checks }) {
  await call("/api/app/calendar/connection", undefined, 204, "DELETE");
  const primary = { handle: "dial-host", name: "Dial Host", title: "Host", biography: "Primary scheduler", timezone: "UTC", focusAreas: [], socialProof: [] };
  await data("/api/app/profile", primary, 200, "PATCH");
  const host = { handle: "west-coast", name: "West Coast Host", title: "Advisor", biography: "West coast scheduler", timezone: "America/Los_Angeles", windows: everyDay(360, 480) };
  const origin = process.env.DIAL_REVIEW_ORIGIN;
  const anonymous = await fetch(origin + "/api/app/calendar-free-hosts", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(host) });
  assert.equal(anonymous.status, 401);
  await anonymous.arrayBuffer();
  assert.equal((await data("/api/app/calendar-free-hosts", { ...host, handle: primary.handle }, 409)).error.code, "host_handle_taken");
  const secondary = await data("/api/app/calendar-free-hosts", host, 201);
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
  const b = await create("second-host-consult", { calendarFreeHostId: secondary.id });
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

  const aBefore = await availability(aPage), bBefore = await availability(bPage);
  const startAt = new Date(Date.parse(`${future}T00:00:00.000Z`) + firstCommonStart * 60_000).toISOString();
  assert.equal(bBefore.slots[0].startAt, startAt, "B’s 06:00 starts at the corresponding UTC instant");
  assert.ok(aBefore.slots.some(slot => slot.startAt === startAt));
  assert.equal(aBefore.slots[0].startAt, new Date(Date.parse(startAt) - 3600_000).toISOString());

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
  checks.push("TEAM-001: owner-created calendar-free host, separate public profiles and local hours, crossed routes refused, same-host conflict, cross-host concurrent times, cancellation and weekly hours isolated.");
}

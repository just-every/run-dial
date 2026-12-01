import assert from "node:assert/strict";
import { recipient, textBody, wireMail } from "./mail-contracts.mjs";

export async function requestOfferJourney({ call, data, deliver, state, future, checks }) {
  const event = await data("/api/app/event-types", {
    slug: "request-offer", title: "Offer a planning call", description: "A half-hour conversation.",
    durationMinutes: 30, color: "#176b5a", locationType: "fixed_link", locationLabel: "Video call",
    locationValue: "https://meeting.example.test/plan", listed: true, alternativeRequestsEnabled: true,
    slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90,
    beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [],
    hours: { uses: "own", windows: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 1080, endMinute: 1200 })) },
  }, 201);
  await data(`/api/app/event-types/${event.id}/publish`, {});
  const eventPath = `/api/public/events/dial-host/${event.slug}`;
  const booking = `/api/public/book/dial-host/${event.slug}`;
  const timesOnDate = hhmm => `${future}T${hhmm}:00.000Z`;
  const busy = (id, from, to) => data("/wire/event", {
    id, payload: { id, status: "confirmed", summary: "Private appointment", start: { dateTime: timesOnDate(from) }, end: { dateTime: timesOnDate(to) } },
  });
  await busy("external-busy", "07:00", "07:30");
  const request = {
    inviteeName: "Avery Invitee", inviteeEmail: "avery-offer@example.test", inviteeTimezone: "UTC",
    windows: [{ date: future, startMinute: 420, endMinute: 600 }],
  };
  const submit = async composition => {
    const review = await data(`${eventPath}/request/review`, composition, 201);
    await call(`${eventPath}/request?nonce=${review.nonce}`, composition, 201);
    const inbox = await data("/api/app/availability-requests?state=submitted");
    const record = inbox.find(row => row.inviteeEmail === composition.inviteeEmail);
    assert.ok(record);
    return `/api/app/availability-requests/${record.id}`;
  };
  const requestPath = await submit(request);
  const reviewPath = `${requestPath}/offer`;
  const anonymous = await fetch(new URL(reviewPath, process.env.DIAL_REVIEW_ORIGIN));
  assert.equal(anonymous.status, 401);
  const review = await data(reviewPath);
  assert.deepEqual(review.slots.map(slot => [slot.startAt, slot.endAt, slot.outsidePublishedHours]), [
    [timesOnDate("07:30"), timesOnDate("08:00"), true],
    [timesOnDate("08:00"), timesOnDate("08:30"), false],
    [timesOnDate("08:30"), timesOnDate("09:00"), false],
  ], "busy time is excluded, the slot fits the requested window, and the hours exception is marked");
  assert.ok(review.slots.every(slot => slot.hostLabel !== slot.inviteeLabel));
  assert.equal((await data("/api/app/booking-links")).length, 0, "suggesting times creates no link or hold");
  const offerMail = snap => wireMail(snap).filter(mail => mail.subject === `Times offered for ${event.title}`);
  await deliver();
  assert.equal(offerMail(await state()).length, 0, "review does not send an offer");

  const [exception, unapproved, alternative] = review.slots;
  const approved = { times: [exception, alternative] };
  await call(reviewPath, { times: [{ ...exception, outsidePublishedHours: false }] }, 409);
  await call(reviewPath, { times: [{ ...alternative, startAt: timesOnDate("10:00"), endAt: timesOnDate("10:30") }] }, 409);
  await busy("new-conflict", "08:30", "09:00");
  await call(reviewPath, approved, 409);
  await data("/wire/event", { id: "new-conflict", remove: true });
  assert.equal((await data("/api/app/booking-links")).length, 0, "a stale or forged selection creates no offer");
  const sends = await Promise.all([call(reviewPath, approved, [201, 409]), call(reviewPath, approved, [201, 409])]);
  assert.deepEqual(sends.map(response => response.status).sort(), [201, 409], "one approval creates one offer even with competing requests");
  const { expiresAt } = await sends.find(response => response.status === 201).json();
  assert.equal((await data(reviewPath)).activeUntil, expiresAt);

  await deliver();
  const emails = offerMail(await state());
  assert.equal(emails.length, 1);
  assert.deepEqual(recipient(emails[0]), [request.inviteeEmail]);
  const body = textBody(emails[0]);
  assert.ok(body.includes(exception.inviteeLabel) && body.includes(alternative.inviteeLabel));
  assert.ok(!body.includes(unapproved.inviteeLabel));
  const url = new URL(body.match(/https?:\/\/[^\s]+\/book\/[^\s]+/u)?.[0]);
  const link = url.searchParams.get("link");
  assert.ok(link);
  const ordinary = async () => (await data(`${booking}/availability?week=${future}`)).slots.map(slot => slot.startAt);
  const offered = (await data(`${booking}/availability?${url.searchParams}`)).slots;
  assert.deepEqual(offered.map(slot => slot.startAt), [exception.startAt, alternative.startAt], "only approved options are in the private offer");
  assert.ok((await ordinary()).includes(unapproved.startAt));
  assert.ok(!(await ordinary()).includes(alternative.startAt), "the ordinary calendar cannot claim the held option");
  await call(`${booking}/selection`, { link, startAt: unapproved.startAt, inviteeTimezone: "UTC" }, 409);
  await call(`${booking}/selection`, { startAt: exception.startAt, inviteeTimezone: "UTC" }, 409);
  const selection = await data(`${booking}/selection`, { link, startAt: exception.startAt, inviteeTimezone: request.inviteeTimezone }, 201);
  const claim = { link, nonce: selection.nonce, startAt: exception.startAt, inviteeTimezone: request.inviteeTimezone, name: request.inviteeName, email: request.inviteeEmail, answers: {} };
  await call(`${booking}/confirm`, { ...claim, email: "different@example.test" }, 400);
  const dateOverride = `/api/app/event-types/${event.id}/availability-overrides/${future}`;
  const ordinarySelection = await data(`${booking}/selection`, { link, startAt: alternative.startAt, inviteeTimezone: request.inviteeTimezone }, 201);
  await data(dateOverride, { mode: "open", windows: [{ startMinute: 1080, endMinute: 1110 }] }, 200, "PUT");
  assert.deepEqual((await data(`${booking}/availability?${url.searchParams}`)).slots.map(slot => slot.startAt), [exception.startAt], "changing published hours cannot turn an ordinary approval into a second exception");
  await call(`${booking}/confirm`, { ...claim, startAt: alternative.startAt, nonce: ordinarySelection.nonce }, 409);
  await data(dateOverride, { mode: "closed", windows: [] }, 200, "PUT");
  await call(`${booking}/confirm`, claim, 409);
  await call(dateOverride, undefined, 204, "DELETE");
  await busy("conflict-after-approval", "07:30", "08:00");
  await call(`${booking}/confirm`, claim, 409);
  await data("/wire/event", { id: "conflict-after-approval", remove: true });
  const receipt = await data(`${booking}/confirm`, claim, 201);
  assert.equal(receipt.occurrence.startAt, exception.startAt);
  const handled = await data(requestPath);
  assert.equal(handled.state, "handled");
  assert.ok(handled.bookingId, "the ordinary booking is recorded on the original request");
  assert.ok((await ordinary()).includes(alternative.startAt), "booking one option releases the unused hold");
  assert.deepEqual(await data(`${eventPath}?${url.searchParams}`), { linkState: "used" });

  const otherRequest = await submit({ ...request, inviteeEmail: "closed-offer@example.test" });
  const otherOffer = `${otherRequest}/offer`;
  const otherReview = await data(otherOffer);
  await data(otherOffer, { times: [otherReview.slots.find(slot => slot.startAt === alternative.startAt)] }, 201);
  await data(`${otherRequest}/state`, { state: "closed" });
  await deliver();
  assert.equal(offerMail(await state()).length, 1, "closing before dispatch cancels the queued offer");
  assert.ok((await ordinary()).includes(alternative.startAt), "closing the request releases its hold");
  await call(otherRequest, undefined, 204, "DELETE");
  assert.equal((await data("/api/app/booking-links")).length, 1, "erasure removes the request's offer definition and capability");
  checks.push("AGENT-002: fresh calendar proposals, approved-only email and private booking link, single booking releases unused holds, closure and erasure end offer authority");
}

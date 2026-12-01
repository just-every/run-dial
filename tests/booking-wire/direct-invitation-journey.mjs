import assert from "node:assert/strict";
import { bookingMail, recipient, textBody } from "./mail-contracts.mjs";

export function invitationActionLinks(text) {
  const unfolded = text.replace(/\r\n[ \t]/gu, "").replaceAll("\\n", "\n");
  const reschedule = /Reschedule: (\S+)/u.exec(unfolded)?.[1];
  const cancel = /Cancel: (\S+)/u.exec(unfolded)?.[1];
  assert.ok(reschedule && cancel && reschedule !== cancel, "the invitation has two distinct direct links");
  return { reschedule: new URL(reschedule), cancel: new URL(cancel) };
}

export async function directInvitationJourney({ origin, provider, base, future, event, goal, budget, state, deliver, calendarWrites, setDirectLinks }) {
  async function call(path, body, status = 200) {
    const response = await fetch(new URL(path, origin), {
      redirect: "manual", credentials: "omit",
      ...(body === undefined ? {} : { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    assert.equal(response.status, status, "sessionless booking endpoint status");
    return response;
  }
  const data = async (...args) => (await call(...args)).json();
  const timezone = "UTC";
  const [initial] = (await data(`${base}/availability?week=${future}`)).slots;
  const selection = { startAt: initial.startAt, inviteeTimezone: timezone };
  const { nonce } = await data(`${base}/selection`, selection, 201);
  const name = "Scoped invitation guest", email = "synthetic-dial-direct@example.test", privateAnswer = "Private details for direct invitation test";
  const receipt = await data(`${base}/confirm`, { ...selection, nonce, name, email, answers: { [goal.key]: "A library sculpture", [budget.key]: privateAnswer } }, 201);
  await deliver();

  function assertPrivate(text, extra = []) {
    for (const value of [privateAnswer, receipt.manageUrl, ...extra]) assert.ok(!text.includes(value), "private booking data stays out of shared responses");
  }
  function providerLinks(snapshot) {
    const write = calendarWrites(snapshot, receipt.bookingReference).at(-1);
    assert.ok(write);
    const body = JSON.parse(write.body);
    const description = provider === "google" ? body.description : body.body.content;
    assertPrivate(description, ["/manage/invite/"]);
    return invitationActionLinks(description);
  }
  async function downloadLinks() {
    const file = await call(receipt.icsUrl);
    assert.match(file.headers.get("content-type"), /^text\/calendar/u);
    const text = await file.text();
    assertPrivate(text, [name, email]);
    return invitationActionLinks(text);
  }
  function assertSameLinks(left, right) {
    assert.ok(left.reschedule.href === right.reschedule.href && left.cancel.href === right.cancel.href, "calendar and ICS use the same per-occurrence links");
  }
  const snapshot = await state();
  const links = providerLinks(snapshot);
  assertSameLinks(links, await downloadLinks());
  const mail = bookingMail(snapshot, receipt.bookingReference).find(entry => recipient(entry).includes(email) && entry.attachments?.length);
  assert.ok(mail, "direct provider sends the opt-in ICS attachment");
  assertSameLinks(links, invitationActionLinks(Buffer.from(mail.attachments[0].content, "base64").toString()));

  const api = action => "/api/public" + links[action].pathname;
  const tokens = Object.fromEntries(Object.entries(links).map(([action, url]) => [action, url.pathname.split("/").at(-1)]));
  assert.equal(links.reschedule.origin, origin);
  assert.equal(links.cancel.origin, origin);
  for (const action of ["reschedule", "cancel"]) {
    assert.match(links[action].pathname, new RegExp(`^/manage/calendar/${action}/[^/]+$`, "u"));
    const view = await call(api(action));
    assert.equal(view.headers.get("cache-control"), "no-store");
    assert.deepEqual(await view.json(), {
      event: { eventTitle: event.title, durationMinutes: 30 },
      host: { name: receipt.host.name, timezone },
      occurrence: { startAt: initial.startAt, endAt: initial.endAt },
    });
    await call(`/api/public/manage/${tokens[action]}`, undefined, 404);
    await call(`/api/public/manage/${tokens[action]}/calendar.ics`, undefined, 404);
    await call(`/api/public/manage/invite/${tokens[action]}/email`, {}, 404);
  }

  const fullToken = new URL(receipt.manageUrl).pathname.split("/").at(-1);
  await call(`/api/public/manage/calendar/reschedule/${fullToken}`, undefined, 404);
  await call(`/api/public/manage/calendar/cancel/${tokens.reschedule}`, {}, 404);
  await call(`/api/public/manage/calendar/reschedule/${tokens.cancel}/availability`, undefined, 404);
  await call(`/api/public/manage/calendar/reschedule/${tokens.cancel}/selection`, selection, 404);
  await call(`/api/public/manage/calendar/reschedule/${tokens.cancel}`, selection, 404);
  const refused = await state();
  for (const table of ["bookings", "booking_history", "delivery_outbox"]) {
    const belongsToBooking = row => (row.booking_id ?? row.id) === receipt.bookingReference;
    const entries = state => state[table].filter(belongsToBooking).map(row => [row.id, row.current_occurrence_id, row.state === "cancelled"]).sort();
    assert.ok(JSON.stringify(entries(refused)) === JSON.stringify(entries(snapshot)),
      "crossed capabilities leave the booking and its effects unchanged");
  }

  const available = await data(`${api("reschedule")}/availability?week=${future}`);
  assertPrivate(JSON.stringify(available), [name, email]);
  const next = available.slots.find(slot => slot.startAt > initial.startAt);
  assert.ok(next);
  const newTime = { startAt: next.startAt, inviteeTimezone: timezone };
  const newSelection = await data(`${api("reschedule")}/selection`, newTime, 201);
  const manage = `/api/public/manage/${fullToken}`;
  await call(`${manage}/reschedule`, { ...newTime, nonce: newSelection.nonce }, 404);
  const manageSelection = await data(`${manage}/reschedule/selection`, newTime, 201);
  await call(api("reschedule"), { ...newTime, nonce: manageSelection.nonce }, 404);
  const payload = { ...newTime, nonce: newSelection.nonce };
  await setDirectLinks(false);
  await call(api("reschedule"), payload, 410);
  await call(api("cancel"), {}, 410);
  assert.ok(!(await (await call(receipt.icsUrl)).text()).includes("/manage/calendar/"), "downloads stop offering the disabled links");
  await setDirectLinks(true);
  assert.deepEqual(await data(api("reschedule"), payload), { rescheduled: true });
  await deliver();

  for (const action of ["reschedule", "cancel"]) {
    const expired = await call(api(action), undefined, 410);
    assertPrivate(await expired.text(), [name, email, event.title, receipt.host.name]);
  }
  await call(api("cancel"), {}, 410);
  await call(api("reschedule"), payload, 410);
  await call(`${api("reschedule")}/selection`, newTime, 410);
  await call(`${api("reschedule")}/availability`, undefined, 410);

  const movedSnapshot = await state();
  const moved = providerLinks(movedSnapshot);
  assert.ok(moved.reschedule.href !== links.reschedule.href && moved.cancel.href !== links.cancel.href, "both links change with the occurrence");
  assertSameLinks(moved, await downloadLinks());
  assert.equal((await data("/api/public" + moved.cancel.pathname)).occurrence.startAt, next.startAt);
  const notices = bookingMail(movedSnapshot, receipt.bookingReference).filter(entry => recipient(entry).includes(email));
  assert.equal(notices.length, 2);
  assert.ok(textBody(notices.at(-1)).includes(receipt.manageUrl), "the invitee's change notice retains the ordinary manage link");

  assert.deepEqual(await data("/api/public" + moved.cancel.pathname, {}), { cancelled: true });
  await call("/api/public" + moved.cancel.pathname, {}, 410);
  await call("/api/public" + moved.reschedule.pathname, undefined, 410);
  assert.equal((await data(manage)).state, "cancelled");
  assert.ok(!(await (await call(receipt.icsUrl)).text()).includes("/manage/calendar/"), "a cancelled ICS carries no active action links");
}

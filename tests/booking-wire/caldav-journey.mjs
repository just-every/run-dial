import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ICAL from "ical.js";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const fixtureOrigin = process.env.DIAL_CALDAV_FIXTURE;
const [password, replacementPassword] = JSON.parse(process.env.DIAL_CALDAV_PASSWORDS);
const username = "host@example.test";
let cookie;
async function call(path, body, expected = 200, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "manual" });
  if (response.status !== expected) {
    const error = await response.clone().json().catch(() => undefined);
    assert.equal(response.status, expected, `${method} ${path.replace(/\/manage\/[^/?]+/gu, "/manage/[redacted]")} ${error?.error?.code ?? ""}`);
  }
  return response;
}
const data = async (...args) => (await call(...args)).json();
const state = () => data("/wire/state");
const fixture = async body => {
  const response = await fetch(fixtureOrigin + "/fixture", body ? { method: "POST", body: JSON.stringify(body) } : {});
  assert.equal(response.status, body ? 204 : 200);
  if (!body) return response.json();
};
const iso = date => date.replaceAll("-", "").replaceAll(":", "").replace(/\.\d+Z$/u, "Z");
const external = (id, slot, extra) => fixture({ action: "external-event", id, ics: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fixture//CalDAV//EN",
  "BEGIN:VEVENT", `UID:${id}@example.test`, "DTSTAMP:20260101T000000Z", `DTSTART:${iso(slot.startAt)}`, `DTEND:${iso(slot.endAt)}`,
  "SUMMARY:Private fixture event", "DESCRIPTION:Private fixture content", ...(extra ? [extra] : []), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n") });
const connect = (pass = password, expected = 200, user = username) => data("/api/app/calendar/caldav", { username: user, password: pass }, expected);
const health = () => data("/api/app/calendar/connection");
const deliver = async () => { await data("/__fixtures/deliver", {}); await data("/__fixtures/deliver", {}); };

await call("/api/app/calendar/caldav", { username, password }, 401);
const workerConfig = await readFile(new URL("./worker.wrangler.toml", import.meta.url), "utf8");
const boot = await call("/auth/bootstrap", { token: /^SETUP_TOKEN = "([^"]+)"/mu.exec(workerConfig)[1], displayName: "CalDAV test host", returnTo: "/app" }, 303);
cookie = boot.headers.get("set-cookie").split(";")[0];
const setup = await data("/api/app/calendar/setup");
assert.equal(setup.provider, "caldav");
assert.equal(setup.pollIntervalMinutes, 5);
assert.equal(setup.configured, true);
assert.equal((await connect(replacementPassword, 400)).error.code, "reauthorization_required");
assert.equal((await health()).state, "disconnected");
await connect();
const connection = (await state()).calendar_connections[0];
assert.ok(Boolean(connection.access_token_ciphertext) && !connection.access_token_ciphertext.includes(password));
assert.equal(connection.refresh_token_ciphertext, null);
assert.ok(!JSON.stringify(await health()).includes(password));
const { calendars } = await data("/api/app/calendar/calendars");
const destination = calendars.find(calendar => calendar.name === "Dial bookings");
const conflict = calendars.find(calendar => calendar.name === "External conflicts");
const other = calendars.find(calendar => calendar.name === "Other writable");
assert.equal(destination.accessRole, "writer");
assert.equal(conflict.accessRole, "reader");
const selectCalendars = (id, expected = 200) => data("/api/app/calendar/selection", { destinationCalendarId: id, conflictCalendarIds: [conflict.id] }, expected, "PUT");
await selectCalendars(conflict.id, 400);
await selectCalendars(destination.id);
assert.equal((await data("/api/app/calendar/check", {})).kind, "healthy");

await call("/api/app/profile", { handle: "caldav-host", name: "CalDAV fixture host", title: "Advisor", biography: "A fixture-backed appointment.", timezone: "UTC", focusAreas: [], socialProof: [] }, 200, "PATCH");
const event = await data("/api/app/event-types", {
  slug: "caldav-meeting", title: "CalDAV appointment", description: "An appointment", durationMinutes: 30, color: "#176b5a",
  locationType: "in_person", locationLabel: "Office", locationValue: "Fixture office", listed: true, alternativeRequestsEnabled: true,
  slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null,
  questions: [], hours: { uses: "own", windows: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })) },
}, 201);
await data("/api/app/mail/check", {});
const correspondencePath = `/api/app/event-types/${event.id}/correspondence`;
const correspondence = await data(correspondencePath);
correspondence.invitationManageLinkEnabled = true;
correspondence.inviteeConfirmationEnabled = false;
correspondence.templates.calendarTitle = "Appointment for {invitee full name}";
correspondence.templates.calendarDescription = "Saved invitation: {event name}. {location}";
await data(correspondencePath, correspondence, 200, "PUT");
await data(`/api/app/event-types/${event.id}/publish`, {});
const base = "/api/public/book/caldav-host/caldav-meeting";
const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const available = path => data(`${path}/availability?week=${future}`);
const slots = (await available(base)).slots;
const [blocked, open] = slots;
const closedDay = slots.at(-1).startAt.slice(0, 10);
const followingDay = new Date(Date.parse(closedDay) + 86400000).toISOString().slice(0, 10);
await fixture({ action: "external-event", id: "all-day", ics: [
  "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:all-day@example.test", "DTSTAMP:20260101T000000Z",
  `DTSTART;VALUE=DATE:${closedDay.replaceAll("-", "")}`, `DTEND;VALUE=DATE:${followingDay.replaceAll("-", "")}`, "END:VEVENT", "END:VCALENDAR", "",
].join("\r\n") });
await external("block", blocked);
await external("same-bounds", blocked);
await external("transparent", open, "TRANSP:TRANSPARENT");
await call("/__fixtures/calendar-cache-expired", {}, 204);
const filtered = await available(base);
assert.ok(!filtered.slots.some(slot => slot.startAt === blocked.startAt));
assert.ok(filtered.slots.some(slot => slot.startAt === open.startAt));
assert.ok(!filtered.slots.some(slot => slot.startAt.startsWith(closedDay)));
const snapshot = await state();
assert.ok(!JSON.stringify([filtered, snapshot.calendar_busy_intervals, snapshot.calendar_busy_read_windows]).includes("Private fixture"));

const choose = (path, slot) => data(`${path}/selection`, { startAt: slot.startAt, inviteeTimezone: "UTC" }, 201);
const proof = (slot, selection) => ({ nonce: selection.nonce, startAt: slot.startAt, inviteeTimezone: "UTC" });
const invitee = { name: "CalDAV invitee", email: "caldav-invitee@example.test", answers: {} };
const picked = await choose(base, open);
await external("late-block", open);
const stale = await data(`${base}/confirm`, { ...proof(open, picked), ...invitee }, 409);
assert.ok(["slot_unavailable", "slot_taken"].includes(stale.error.code));
assert.equal((await state()).bookings.length, 0);

const book = async slot => {
  const payload = { ...proof(slot, await choose(base, slot)), ...invitee };
  const receipt = await data(`${base}/confirm`, payload, 201);
  await data(`${base}/confirm`, payload, 200);
  return "/api/public" + new URL(receipt.manageUrl).pathname;
};
const free = filtered.slots.filter(slot => slot.startAt !== open.startAt);
await fixture({ action: "lose-put" });
const manage = await book(free[0]);
await deliver();
const retry = (await state()).delivery_outbox.find(row => row.kind === "calendar_upsert" && row.state === "pending");
assert.ok(retry, "a transient response after the write leaves the calendar command pending");
await call("/__fixtures/due", { id: retry.id }, 204);
await deliver();
const parse = raw => new ICAL.Component(ICAL.parse(raw)).getFirstSubcomponent("vevent");
let wire = await fixture();
assert.equal(wire.managed.length, 1);
assert.equal(wire.writes.length, 1);
const original = wire.managed[0], originalEvent = parse(original.body);
const uid = originalEvent.getFirstPropertyValue("uid");
const booking = (await state()).bookings[0];
assert.equal(uid, booking.ical_uid);
assert.equal(originalEvent.getFirstPropertyValue("summary"), `Appointment for ${invitee.name}`);
assert.match(originalEvent.getFirstPropertyValue("description"), /Saved invitation: CalDAV appointment.*Fixture office/su);
assert.match(originalEvent.getFirstPropertyValue("description"), /\/manage\//u);
assert.equal(originalEvent.getFirstPropertyValue("location"), "Fixture office");
assert.equal(originalEvent.getFirstPropertyValue("attendee"), `mailto:${invitee.email}`);
assert.equal(originalEvent.getFirstPropertyValue("dtstart").toJSDate().toISOString(), free[0].startAt);
assert.ok((await state()).delivery_outbox.some(row => row.kind === "mail_send" && row.state === "succeeded" && JSON.parse(row.payload_json).recipientRole === "invitee"));
await selectCalendars(other.id, 409);
assert.equal((await connect(password, 409, "different@example.test")).error.code, "calendar_provider_switch_blocked");

const reschedule = `${manage}/reschedule`;
const next = (await available(reschedule)).slots.find(slot => slot.startAt === free[1].startAt);
await data(reschedule, { ...proof(next, await choose(reschedule, next)), reason: "Move the fixture booking" });
await deliver();
wire = await fixture();
assert.equal(wire.managed.length, 1);
assert.equal(wire.writes.length, 2);
assert.equal(wire.managed[0].path, original.path);
const moved = parse(wire.managed[0].body);
assert.equal(moved.getFirstPropertyValue("uid"), uid);
assert.equal(moved.getFirstPropertyValue("sequence"), 1);
assert.equal(moved.getFirstPropertyValue("dtstart").toJSDate().toISOString(), next.startAt);

const cancel = await book(free[2]);
await deliver();
await data(`${cancel}/cancel`, { reason: "Cancel from Dial" });
await deliver();
assert.equal((await fixture()).managed.length, 1);
assert.equal((await fixture()).writes.filter(write => write.method === "DELETE").length, 1);

await fixture({ action: "external-delete", path: original.path });
const tick = Math.ceil(Date.now() / 300000) * 300000;
const cron = at => data("/__fixtures/poll-cron", { now: new Date(at).toISOString() });
const reports = (await fixture()).reportCount;
await cron(tick - 60000);
assert.equal((await fixture()).reportCount, reports);
assert.equal((await state()).bookings.find(row => row.id === booking.id).state, "rescheduled");
await cron(tick);
assert.ok((await fixture()).reportCount > reports);
await cron(tick + 300000);
const polled = await state();
assert.equal(polled.bookings.find(row => row.id === booking.id).state, "cancelled");
assert.equal(polled.bookings.find(row => row.id === booking.id).cancelled_reason, "deleted_in_caldav_calendar");
assert.equal(polled.booking_history.filter(row => row.booking_id === booking.id && row.actor_type === "calendar_provider").length, 1);

await fixture({ action: "rotate" });
await call("/api/app/calendar/check", {}, 503);
assert.equal((await health()).reason, "reauthorization_required");
const unavailable = await available(base);
assert.equal(unavailable.state, "temporarily_unavailable");
assert.deepEqual(unavailable.slots, []);
await data(`${base}/selection`, { startAt: free[3].startAt, inviteeTimezone: "UTC" }, 503);
await connect(replacementPassword);
assert.equal((await health()).destinationCalendarId, destination.id);
assert.equal((await data("/api/app/calendar/check", {})).kind, "healthy");
await call("/api/app/calendar/connection", undefined, 204, "DELETE");
assert.equal((await health()).state, "disconnected");
assert.equal((await health()).destinationCalendarId, null);
console.log("CAL-011 public-door journey passed.");

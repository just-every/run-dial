import assert from "node:assert/strict";
import { contract } from "./contract.mjs";
import { fixture } from "./first-run/fixture.mjs";

const content = {
  name: "Cedar Cycle Studio",
  timeZone: "America/Denver",
  about: "Bicycle fitting and maintenance.",
  address: "12 Cedar Lane, Boulder, CO",
  offers: [
    { name: "Bike fitting", minutes: 45 },
    { name: "Bike fitting", minutes: 30, price: 150 },
  ],
  hours: { mon: ["09:00-12:00", "13:00-17:00"], tue: ["09:00-17:00"], sat: [] },
};

async function apply(send, answers = content, hosted = false) {
  const result = await send("/__fixture/first-content", { body: { content: answers, hosted } });
  assert.equal(result.status, 204, await result.text());
}

async function claim({ runtime, send, setCookie }) {
  const boot = await send("/auth/bootstrap", { body: { token: runtime.SETUP_TOKEN, displayName: "Owner", returnTo: "/setup" } });
  assert.equal(boot.status, 303);
  setCookie(boot.headers.get("set-cookie").split(";")[0]);
}

contract(["OPER-005", "HOME-001", "EVENT-006"], "installer opens native booking and requests once without claiming an owner or recording a link copy", async t => {
  const install = await fixture(t);
  const { send, db } = install;
  await Promise.all([apply(send), apply(send)]);
  const receipt = await db.prepare("SELECT * FROM dial_first_content").first();
  assert.equal(receipt.event_count, 2);
  assert.equal(receipt.published_count, 2);
  assert.equal(await db.prepare("SELECT * FROM oa_operators").first(), null);
  assert.equal(await db.prepare("SELECT * FROM host_link_copy_reports").first(), null);
  assert.equal((await send("/app", { anonymous: true })).headers.get("location"), "/signin?next=%2Fapp");
  await claim(install);
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), "/book/cedar-cycle-studio");
  assert.equal((await send("/setup")).headers.get("location"), "/app");
  assert.equal((await send("/app")).status, 200);
  const invitation = await send("/api/app/operators", { body: { email: "staff@cedar-cycle.example" } });
  assert.equal(invitation.status, 201);
  const { operator } = await invitation.json();
  assert.equal((await send(`/api/app/operators/${operator.id}/remove`, { body: {} })).status, 204);

  const publicProfile = await (await send("/api/public/profiles/cedar-cycle-studio", { anonymous: true })).json();
  assert.equal(publicProfile.profile.name, content.name);
  assert.equal(publicProfile.profile.biography, content.about);
  const events = Object.fromEntries(publicProfile.eventTypes.map(event => [event.slug, event]));
  assert.equal(events["bike-fitting"].durationMinutes, 45);
  assert.equal(events["bike-fitting"].requestOnly, false);
  assert.equal(events["bike-fitting-2"].requestOnly, true);
  assert.equal(events["bike-fitting"].locationValue, undefined);
  const windows = await db.prepare("SELECT weekday,start_minute,end_minute FROM recurring_availability_windows w JOIN event_types e ON e.id=w.event_type_id WHERE e.slug='bike-fitting' ORDER BY weekday,start_minute").all();
  assert.deepEqual(windows.results, [
    { weekday: 1, start_minute: 540, end_minute: 720 },
    { weekday: 1, start_minute: 780, end_minute: 1020 },
    { weekday: 2, start_minute: 540, end_minute: 1020 },
  ]);

  await db.batch([db.prepare("DELETE FROM host_profiles"), db.prepare("DELETE FROM event_types"), db.prepare("DELETE FROM availability_schedules")]);
  await apply(send, { ...content, name: "Changed answers" });
  assert.deepEqual(await db.prepare("SELECT * FROM dial_first_content").first(), receipt);
  assert.equal(await db.prepare("SELECT id FROM host_profiles").first(), null);
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), null);
  assert.equal((await send("/app")).status, 200);
});

contract(["OPER-005", "EVENT-006"], "installer preserves owner data and keeps hosted offers in drafts when mail is off", async t => {
  const install = await fixture(t);
  const { send, db } = install;
  await claim(install);
  await apply(send, content, true);
  const readDrafts = () => db.prepare("SELECT id,slug,status FROM event_types ORDER BY slug").all();
  const { results: drafts } = await readDrafts();
  assert.deepEqual(drafts.map(({ slug, status }) => [slug, status]), [["bike-fitting", "draft"], ["bike-fitting-2", "draft"]]);
  const link = await send("/api/app/booking-links", {
    body: { eventTypeId: drafts[1].id, kind: "single_use", expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
  });
  assert.equal(link.status, 404, "a priced draft cannot issue a direct booking link");
  assert.equal(await db.prepare("SELECT count(*) AS n FROM booking_links").first("n"), 0);
  assert.equal((await send("/app")).headers.get("location"), "/setup");
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), null);
  const profile = await (await send("/api/app/profile")).json();
  const updated = await send("/api/app/profile", { method: "PATCH", body: { ...profile, name: "Owner edit" } });
  assert.equal(updated.status, 200);
  await apply(send, { ...content, about: "Different answers" });
  assert.deepEqual((await readDrafts()).results, drafts);
  assert.equal((await (await send("/api/app/profile")).json()).name, "Owner edit");
});

contract("OPER-005", "installer fills an empty scheduler only and leaves an existing manual profile untouched", async t => {
  const install = await fixture(t);
  const { send, db } = install;
  await claim(install);
  const manual = { handle: "manual", name: "Manual host", title: "Host", biography: "Owner content.", timezone: "UTC", focusAreas: [], socialProof: [] };
  assert.equal((await send("/api/app/profile", { method: "PATCH", body: manual })).status, 200);
  await apply(send);
  assert.equal(await db.prepare("SELECT id FROM dial_first_content").first(), null);
  assert.equal(await db.prepare("SELECT id FROM event_types").first(), null);
  assert.equal((await (await send("/api/app/profile")).json()).handle, manual.handle);
});

contract(["OPER-005", "EVENT-006"], "public appointments and requests wait for the native owner who receives them", async t => {
  const install = await fixture(t);
  const { send } = install;
  await apply(send);
  assert.equal((await send("/api/public/events/cedar-cycle-studio/bike-fitting", { anonymous: true })).status, 404);
  assert.equal((await send("/api/public/events/cedar-cycle-studio/bike-fitting-2", { anonymous: true })).status, 404);
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), null);
  await claim(install);
  assert.equal((await send("/api/public/events/cedar-cycle-studio/bike-fitting", { anonymous: true })).status, 200);
  assert.equal((await send("/api/public/events/cedar-cycle-studio/bike-fitting-2", { anonymous: true })).status, 200);
});

contract(["OPER-005", "EVENT-006"], "a seeded free appointment confirms once and a priced appointment only takes requests", async t => {
  const install = await fixture(t);
  const { send, db } = install;
  await apply(send);
  await claim(install);
  const date = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const bookingPath = "/api/public/book/cedar-cycle-studio/bike-fitting";
  const availability = await send(`${bookingPath}/availability?week=${date}`, { anonymous: true });
  assert.equal(availability.status, 200);
  const { slots: [slot] } = await availability.json();
  assert.ok(slot);
  const time = { startAt: slot.startAt, inviteeTimezone: "UTC" };
  assert.equal((await send(`${bookingPath}-2/availability?week=${date}`, { anonymous: true })).status, 404);
  const paidSelection = await send(`${bookingPath}-2/selection`, { anonymous: true, body: time });
  assert.equal(paidSelection.status, 404);

  const selection = await send(`${bookingPath}/selection`, { anonymous: true, body: time });
  assert.equal(selection.status, 201);
  const { nonce } = await selection.json();
  const booking = { ...time, nonce, name: "Cedar customer", email: "client@cedar-cycle.example", answers: {} };
  const confirmed = await send(`${bookingPath}/confirm`, { anonymous: true, body: booking });
  assert.equal(confirmed.status, 201);
  const replayed = await send(`${bookingPath}/confirm`, { anonymous: true, body: booking });
  assert.equal(replayed.status, 200);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM bookings").first("n"), 1);
  assert.equal(await db.prepare("SELECT location_value FROM bookings").first("location_value"), content.address);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM payment_holds").first("n"), 0);

  const requestPath = "/api/public/events/cedar-cycle-studio/bike-fitting-2/request";
  const request = {
    inviteeName: booking.name, inviteeEmail: booking.email, inviteeTimezone: "UTC",
    windows: [{ date, startMinute: 540, endMinute: 720 }],
  };
  const review = await send(`${requestPath}/review`, { anonymous: true, body: request });
  assert.equal(review.status, 201);
  const receipt = await send(`${requestPath}?nonce=${(await review.json()).nonce}`, { anonymous: true, body: request });
  assert.equal(receipt.status, 201);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM availability_requests").first("n"), 1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM delivery_outbox WHERE kind='mail_send' AND json_extract(payload_json,'$.to')=?")
    .bind(install.runtime.OWNER_EMAIL).first("n"), 2);
});

contract("OPER-005", "overlapping company hours preserve their full open interval", async t => {
  const { send, db } = await fixture(t);
  await apply(send, { ...content, hours: { mon: ["10:00-13:00", "09:00-11:00", "14:00-17:00"] } });
  const { windows_json } = await db.prepare("SELECT windows_json FROM availability_schedules").first();
  assert.deepEqual(JSON.parse(windows_json), [
    { weekday: 1, startMinute: 540, endMinute: 780 },
    { weekday: 1, startMinute: 840, endMinute: 1020 },
  ]);
});

contract("DATA-001", "a new company answer hash on an initialized database does not interrupt an owner export", async t => {
  const { send, db } = await fixture(t);
  await apply(send);
  const receipt = await db.prepare("SELECT * FROM dial_first_content").first();
  await db.prepare("INSERT INTO dial_portability_admission (id,kind,expires_at) VALUES ('active-export','export',?)")
    .bind(Date.now() + 60_000).run();
  await apply(send, { ...content, about: "New answers on an initialized checkout." });
  assert.deepEqual(await db.prepare("SELECT * FROM dial_first_content").first(), receipt);
});

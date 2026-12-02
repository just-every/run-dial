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
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), "/book/cedar-cycle-studio");
  assert.equal((await send("/app", { anonymous: true })).headers.get("location"), "/signin?next=%2Fapp");
  await claim(install);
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
  await apply(send, { ...content, offers: content.offers.slice(0, 1) }, true);
  const draft = await db.prepare("SELECT id,status FROM event_types").first();
  assert.equal(draft.status, "draft");
  assert.equal((await send("/app")).headers.get("location"), "/setup");
  assert.equal((await send("/", { anonymous: true })).headers.get("location"), null);
  const profile = await (await send("/api/app/profile")).json();
  const updated = await send("/api/app/profile", { method: "PATCH", body: { ...profile, name: "Owner edit" } });
  assert.equal(updated.status, 200);
  await apply(send, { ...content, about: "Different answers" });
  assert.deepEqual(await db.prepare("SELECT id,status FROM event_types").first(), draft);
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

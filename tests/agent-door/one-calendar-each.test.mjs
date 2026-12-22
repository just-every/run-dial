import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { eventInput } from "./native-owner.mjs";
import { sourceCalendar } from "./move-in-fixture.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const zone = "Europe/London";

/** A Dial with the first person's calendar still to fill, and the calls an agent makes. */
async function dial() {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const scopeOf = tool => tool.startsWith("move_in.") ? "dial:move-in"
    : ({ "availability.slots": "dial:availability", "bookings.create": "dial:book", "bookings.cancel": "dial:cancel" })[tool]
      ?? (/\.(save|add|remove|create|publish|check)/.test(tool) ? "dial:write" : "dial:read");
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, scopeOf(tool));
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const moveIn = async (files, whose = {}) => {
    const saved = await write("move_in.prepare", { files, ...whose });
    let step;
    for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint });
    assert.equal(step.state, "completed");
    return saved;
  };
  const tomas = () => write("people.add", { handle: "tomas", name: "Tomas Okoro", title: "Physiotherapist", biography: "Recovery.", timezone: zone, focusAreas: [], socialProof: [] });
  const publicEvent = async (slug, person) => {
    const { id } = await write("event.create", { ...eventInput(slug), bookingHorizonDays: 365, ...(person ? { person } : {}) });
    await write("event.publish", { id });
    return id;
  };
  return { r, call, ok, write, moveIn, tomas, publicEvent };
}

contract(["TEAM-001", "DATA-003", "AGENT-001"], "moved-in bookings, a second person and a shared page never sell one person's time twice", async () => {
  const { r, call, ok, write, moveIn, tomas, publicEvent } = await dial();
  try {
    const { booking, files } = sourceCalendar();
    const list = [booking(1, 0), booking(2, 1)];
    await moveIn(files(list));
    await tomas();
    // With two people a move-in call must say whose it is, and only the first person's calendar can take one.
    assert.equal(errorCode(await call("move_in.preview", { files: files(list) })), "person_required");
    assert.equal(errorCode(await call("move_in.preview", { files: files(list), person: "tomas" })), "move_in_first_person_only");

    await write("delivery.check", {});
    // The first person's handle came with the move.
    const first = (await ok("people.list", {})).people.find(person => person.first).handle;
    const events = { first: await publicEvent("first-visit", first), tomas: await publicEvent("tomas-visit", "tomas") };
    const at = (item, time = "10:00") => new Date(`${item.day}T${time}:00${item.day.slice(5, 7) >= "04" && item.day.slice(5, 7) <= "10" ? "+01:00" : "+00:00"}`).toISOString();
    const [moved] = (await ok("bookings.list", { person: first })).bookings;
    const book = (eventTypeId, startAt, name) => call("bookings.create", { eventTypeId, startAt, inviteeTimezone: zone, name, email: `${name.toLowerCase()}@example.invalid`, answers: {}, idempotency_key: randomUUID() });
    const taken = moved.occurrence.startAt;
    assert.ok(errorCode(await book(events.first, taken, "Ada")), "a moved-in time is not sold again");
    assert.ok(!errorCode(await book(events.tomas, taken, "Bo")), "it is free on the other person's calendar");

    // The old scheduler moves one booking to a time Tomas has, and the other to a time the first person has given out in Dial.
    const tomasHas = at(booking(0, 4)), dialHas = at(booking(0, 5));
    assert.ok(!errorCode(await book(events.tomas, tomasHas, "Cleo")));
    assert.ok(!errorCode(await book(events.first, dialHas, "Dov")));
    const [one, two] = list;
    Object.assign(one, { cancelled: true, movedTo: "soren-round0-1b" });
    Object.assign(two, { cancelled: true, movedTo: "soren-round0-2b" });
    list.push({ ...one, ref: "soren-round0-1b", day: booking(0, 4).day, cancelled: false, movedTo: undefined },
      { ...two, ref: "soren-round0-2b", day: booking(0, 5).day, cancelled: false, movedTo: undefined });
    await moveIn(files(list), { person: first });
    const { openDifferences } = await ok("move_in.status", {});
    const differs = email => openDifferences.find(item => item.sourceStartAt === (email === one.email ? tomasHas : dialHas)).bookingId;
    const follow = bookingId => call("move_in.settle", { bookingId, action: "follow", idempotency_key: randomUUID() });
    assert.equal((await follow(differs(one.email))).result.structuredContent.startAt, tomasHas, "Tomas's booking does not stand in the way");
    assert.equal(errorCode(await follow(differs(two.email))), "slot_taken");
    for (const person of [first, "tomas"]) {
      const times = (await ok("bookings.list", { person })).bookings.filter(item => item.state !== "cancelled").map(item => item.occurrence.startAt);
      assert.equal(new Set(times).size, times.length, `${person} has no time twice`);
    }

    // A page over both. A selection made to move a booking cannot be spent on the page.
    const page = await write("shared_pages.save", { handle: "clinic", slug: "visit", name: "Clinic", title: "Visit", description: "", eventTypeIds: Object.values(events) });
    assert.equal(page.people.length, 2);
    const visit = (path, body) => r.request(`${r.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(20_000), headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.7" } });
    const choice = { startAt: at(booking(0, 8)), inviteeTimezone: zone };
    const selection = await (await visit("book/clinic/visit/selection", choice)).json();
    const made = await (await visit("book/clinic/visit/confirm", { ...choice, nonce: selection.nonce, name: "Eve", email: "eve@example.invalid", answers: {} })).json();
    const manage = new URL(made.manageUrl).pathname.slice(1);
    const later = { startAt: at(booking(0, 9)), inviteeTimezone: zone };
    const { nonce } = await (await visit(`${manage}/reschedule/selection`, later)).json();
    const stray = await visit("book/clinic/visit/confirm", { ...later, nonce, name: "Eve", email: "eve@example.invalid", answers: {} });
    assert.equal(stray.status, 404, await stray.text());
  } finally { await r.close(); }
});

contract(["TEAM-001", "DATA-003"], "taking a first move back out after a second person joined keeps the first person's profile", async () => {
  const { r, ok, write, call, moveIn, tomas } = await dial();
  try {
    const { booking, files } = sourceCalendar();
    const saved = await moveIn(files([booking(1, 0)]));
    const first = (await ok("people.list", {})).people[0];
    await tomas();
    let step;
    for (let n = 0; n < 20 && step?.state !== "undone"; n++) step = await write("move_in.undo", { jobId: saved.jobId, fingerprint: saved.fingerprint });
    assert.equal(step.state, "undone");
    const { people } = await ok("people.list", {});
    assert.deepEqual(people.map(person => [person.handle, person.first]), [[first.handle, true], ["tomas", false]]);
    assert.equal(errorCode(await call("event.list", {})), "person_required");
  } finally { await r.close(); }
});

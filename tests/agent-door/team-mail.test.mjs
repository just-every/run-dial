import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { sourceCalendar } from "./move-in-fixture.mjs";
import { eventInput } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const london = "Europe/London";
const people = {
  rosa: { name: "Rosa Lind", timezone: "America/New_York", link: "https://meet.example.invalid/room-rosa" },
  tomas: { name: "Tomas Okoro", timezone: "America/Los_Angeles", link: "https://meet.example.invalid/room-tomas" },
};
const other = who => people[who === "rosa" ? "tomas" : "rosa"];
/** 15:00 UTC, `days` from today. */
const at = (days, hour = 15) => new Date(new Date(Date.now() + days * 86_400_000).setUTCHours(hour, 0, 0, 0)).toISOString();

async function team(run) {
  const mail = [];
  const r = await reportRuntime({ async interceptMail(request) {
    const message = await request.json();
    mail.push({ to: message.personalizations[0].to[0].email, subject: message.subject,
      text: message.content.map(part => part.value).join(" "),
      files: (message.attachments ?? []).map(file => Buffer.from(file.content, "base64").toString().replace(/\r\n /g, "")) });
  } });
  r.release();
  const scopeOf = tool => ({ "availability.slots": "dial:availability", "bookings.create": "dial:book", "bookings.reschedule": "dial:reschedule", "bookings.cancel": "dial:cancel", "clients.stop": "dial:stop" })[tool]
    ?? (/\.(save|add|remove|create|publish|check)/.test(tool) ? "dial:write" : "dial:read");
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, scopeOf(tool));
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  let visitors = 0;
  const post = async (path, body) => {
    const response = await r.request(`${r.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body),
      headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors}` } });
    const result = await response.json();
    assert.ok(response.ok, `${path} ${response.status} ${JSON.stringify(result)}`);
    return result;
  };
  const owner = async (path, body) => {
    const response = await r.api(`/api/app/${path}`, { method: "POST", body: JSON.stringify(body) });
    const result = await response.json();
    assert.ok(response.ok, `${path} ${response.status} ${JSON.stringify(result)}`);
    return result;
  };
  const address = name => `${name.toLowerCase()}@example.invalid`;
  /** A customer books on a public page: `rosa/visit-rosa`, or the shared `clinic/visit`. */
  const visit = async (page, name, startAt) => {
    const choice = { startAt, inviteeTimezone: london }, { nonce } = await post(`book/${page}/selection`, choice);
    const receipt = await post(`book/${page}/confirm`, { ...choice, nonce, name, email: address(name), answers: {} });
    return { ...receipt, token: new URL(receipt.manageUrl).pathname.split("/").at(-1) };
  };
  const agentBooks = (who, name, startAt) => write("bookings.create", { eventTypeId: events[who], startAt, inviteeTimezone: london, name, email: address(name), answers: {} });
  const letters = name => mail.filter(message => message.to === address(name));
  const subjects = name => letters(name).map(message => message.subject.split(":")[0]);
  const settle = async (what, done) => {
    for (let tries = 0; tries < 60; tries++) {
      if (done()) return;
      await r.scheduled();
      await delay(250);
    }
    assert.fail(`${what}: ${JSON.stringify(mail.map(message => [message.to, message.subject]))}`);
  };
  const awaitSubjects = async (name, expected) => {
    await settle(`${name} ${expected}`, () => letters(name).length >= expected.length);
    assert.deepEqual(subjects(name), expected, name);
  };
  /** The message is this person's: their name, their room, and nothing of the other's. */
  const isFrom = (who, message, label, { zone = true, place = true } = {}) => {
    const all = [message.text, ...message.files].join(" ");
    assert.ok(all.includes(people[who].name), `${label} names ${people[who].name}: ${message.text}`);
    for (const wrong of [other(who).name, other(who).link, `(${other(who).timezone})`]) assert.ok(!all.includes(wrong), `${label} holds ${wrong}: ${message.text}`);
    if (zone) assert.ok(message.text.includes(`(${people[who].timezone})`), `${label} gives ${people[who].timezone}: ${message.text}`);
    if (place) assert.ok(message.text.includes(people[who].link), `${label} gives the place: ${message.text}`);
    for (const file of message.files) assert.ok(file.includes(`LOCATION:${people[who].link}`), `${label} calendar file: ${file}`);
  };
  const events = {};
  try {
    const profile = (handle, who) => ({ handle, name: who.name, timezone: who.timezone, title: "Physiotherapist", biography: "Sports injuries and recovery.", focusAreas: [], socialProof: [] });
    await write("profile.save", profile("rosa", people.rosa));
    await write("people.add", profile("tomas", people.tomas));
    for (const [who, person] of Object.entries(people)) {
      events[who] = (await write("event.create", { ...eventInput(`visit-${who}`), title: "Clinic visit", locationValue: person.link, person: who })).id;
    }
    await write("delivery.check", {});
    for (const id of Object.values(events)) await write("event.publish", { id });
    await run({ r, mail, events, call, ok, write, post, owner, visit, agentBooks, address, letters, subjects, settle, awaitSubjects, isFrom });
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
}

contract(["TEAM-001", "AGENT-001", "NOTIFY-001"], "every customer mail names the person booked, their zone and their room, once for each change", () => team(async t => {
  const { r, call, ok, write, post, owner, visit, agentBooks, letters, subjects, settle, awaitSubjects, isFrom, events } = t;
  const current = async (who, name) => {
    const [found] = (await ok("bookings.list", { person: who, query: name })).bookings;
    return { id: found.id, occurrenceId: found.occurrence.id };
  };
  const cycle = ["Confirmed", "Rescheduled", "Booking cancelled"];

  // An agent books, moves and cancels with each person's own event.
  for (const [who, name, hour] of [["tomas", "Finn", 14], ["rosa", "Amy", 16]]) {
    await agentBooks(who, name, at(9, hour));
    await awaitSubjects(name, cycle.slice(0, 1));
    await write("bookings.reschedule", { ...await current(who, name), startAt: at(10, hour), inviteeTimezone: london });
    await awaitSubjects(name, cycle.slice(0, 2));
    await write("bookings.cancel", { ...await current(who, name), reason: "Clinic closed" });
    await awaitSubjects(name, cycle);
    letters(name).forEach((message, index) => isFrom(who, message, `${name} ${cycle[index]}`, { place: index < 2 }));
    assert.equal(letters(name)[0].files.length, 1);
  }

  // One shared page. Two come for one time, so each person takes one.
  await write("shared_pages.save", { handle: "clinic", slug: "visit", name: "Harbor Clinic", title: "Clinic visit", description: "See whoever is free first.", eventTypeIds: Object.values(events) });
  const receipts = {};
  for (const name of ["Gail", "Hugo"]) receipts[name] = await visit("clinic/visit", name, at(11));
  const taken = {};
  for (const name of ["Gail", "Hugo"]) taken[receipts[name].host.name === people.rosa.name ? "rosa" : "tomas"] = name;
  assert.deepEqual(Object.keys(taken).sort(), ["rosa", "tomas"]);
  for (const [who, name] of Object.entries(taken)) {
    await awaitSubjects(name, ["Confirmed"]);
    isFrom(who, letters(name)[0], `${name} shared confirmation`);
    const page = await (await r.request(`${r.origin}/api/public/manage/${receipts[name].token}`)).json();
    assert.equal((page.booking ?? page).host.name, people[who].name, "the private page names the person booked");
  }
  // The customer of the second person moves and cancels with their own link; an agent does it for the first person's.
  const invitee = `manage/${receipts[taken.tomas].token}`, choice = { startAt: at(12), inviteeTimezone: london };
  const { nonce } = await post(`${invitee}/reschedule/selection`, choice);
  const moved = await post(`${invitee}/reschedule`, { ...choice, nonce });
  await awaitSubjects(taken.tomas, cycle.slice(0, 2));
  await post(`manage/${new URL((moved.booking ?? moved).manageUrl).pathname.split("/").at(-1)}/cancel`, {});
  await awaitSubjects(taken.tomas, cycle);
  letters(taken.tomas).forEach((message, index) => isFrom("tomas", message, `${taken.tomas} ${cycle[index]} by link`, { place: index < 2 }));
  await write("bookings.reschedule", { ...await current("rosa", taken.rosa), startAt: at(13), inviteeTimezone: london });
  await awaitSubjects(taken.rosa, cycle.slice(0, 2));
  await write("bookings.cancel", await current("rosa", taken.rosa));
  await awaitSubjects(taken.rosa, cycle);
  letters(taken.rosa).forEach((message, index) => isFrom("rosa", message, `${taken.rosa} ${cycle[index]} on the shared page`, { place: index < 2 }));

  // The clinic's own screens, on a booking of the second person: ask for a new time, move, cancel.
  await visit("tomas/visit-tomas", "Olga", at(14));
  await awaitSubjects("Olga", ["Confirmed"]);
  const olga = (await current("tomas", "Olga")).id;
  await owner(`bookings/${olga}/reschedule-request`, { message: "Tomas is away", releaseTime: false });
  await settle("the request for a new time", () => letters("Olga").length === 2);
  isFrom("tomas", letters("Olga")[1], "request for a new time", { zone: false, place: false });
  await owner(`bookings/${olga}/reschedule`, { startAt: at(15), inviteeTimezone: london });
  await settle("the move by the clinic", () => letters("Olga").length === 3);
  await owner(`bookings/${olga}/cancel`, {});
  await settle("the cancellation by the clinic", () => letters("Olga").length === 4);
  assert.deepEqual(subjects("Olga").slice(2), cycle.slice(1));
  isFrom("tomas", letters("Olga")[2], "move by the clinic");
  isFrom("tomas", letters("Olga")[3], "cancellation by the clinic", { place: false });

  // Reminders, after a move, are for the new time and the right person. The clock is brought to them.
  await agentBooks("tomas", "Remy", at(20));
  await awaitSubjects("Remy", cycle.slice(0, 1));
  await write("bookings.reschedule", { ...await current("tomas", "Remy"), startAt: at(21), inviteeTimezone: london });
  await awaitSubjects("Remy", cycle.slice(0, 2));
  const remy = await current("tomas", "Remy");
  await r.db.prepare("UPDATE delivery_outbox SET next_attempt_at=? WHERE kind='reminder' AND booking_id=? AND state='pending'").bind(new Date().toISOString(), remy.id).run();
  await settle("both reminders", () => letters("Remy").length === 4);
  for (const reminder of letters("Remy").slice(2)) {
    assert.match(reminder.subject, /reminder|starts|upcoming/i);
    isFrom("tomas", reminder, "reminder", { zone: false });
  }

  // A held booking with the second person writes nothing until the owner decides, then once. A stop silences the agent's cancellation.
  await r.adopt(heldPolicy());
  const args = { eventTypeId: events.tomas, startAt: at(27), inviteeTimezone: london, name: "Ines", email: "ines@example.invalid", answers: {}, idempotency_key: randomUUID() };
  const held = await call("bookings.create", args);
  assert.equal(held.result.resultType, "input_required", JSON.stringify(held.result));
  await r.scheduled();
  assert.equal(letters("Ines").length, 0);
  assert.equal((await r.decide(held)).body.approval.state, "executed");
  await r.adopt(openPolicy());
  await awaitSubjects("Ines", ["Confirmed"]);
  isFrom("tomas", letters("Ines")[0], "held booking");
  await ok("clients.stop", { email: "ines@example.invalid", idempotency_key: randomUUID() });
  const gone = await write("bookings.cancel", await current("tomas", "Ines"));
  assert.equal(gone.notices.contactStopped, true);

  // With host approval on the second person's event, neither the request nor the confirmation names anyone else.
  await write("event.save_approval", { id: events.tomas, approval: { required: true, windowHours: 24 } });
  const slot = { startAt: at(29), inviteeTimezone: london }, { nonce: asked } = await post("book/tomas/visit-tomas/selection", slot);
  await post("book/tomas/visit-tomas/confirm", { ...slot, nonce: asked, name: "Vera", email: "vera@example.invalid", answers: {} });
  await settle("the approval request", () => letters("Vera").length === 1);
  const [pending] = (await (await r.api("/api/app/booking-approvals")).json()).filter(row => row.inviteeEmail === "vera@example.invalid");
  await owner(`booking-approvals/${pending.id}/decision`, { decision: "approve" });
  await settle("the approval", () => subjects("Vera").includes("Confirmed"));
  for (let run = 0; run < 4; run++) { await r.scheduled(); await delay(250); }
  assert.equal(new Set(subjects("Vera")).size, letters("Vera").length, `once each: ${subjects("Vera")}`);
  isFrom("tomas", letters("Vera")[subjects("Vera").indexOf("Confirmed")], "approved booking");
  for (const message of letters("Vera")) assert.ok(!message.text.includes(people.rosa.name) && !message.text.includes(people.rosa.link), message.text);
  const off = await r.api(`/api/app/event-types/${events.tomas}/approval`, { method: "PUT", body: JSON.stringify({ required: false, windowHours: 24 }) });
  assert.ok(off.ok, `approval off ${off.status}`);

  // The words the second person's event is given are filled with their name.
  const words = await ok("event.get_correspondence", { id: events.tomas });
  await write("event.save_correspondence", { id: events.tomas, correspondence: { ...words, templates: { ...words.templates, confirmationBody: "You see {host name} at {location}." } } });
  await agentBooks("tomas", "Wren", at(22));
  await awaitSubjects("Wren", ["Booking confirmed"]);
  assert.ok(letters("Wren")[0].text.includes(`You see ${people.tomas.name} at Meeting link: ${people.tomas.link}.`), letters("Wren")[0].text);

  // Asking the second person for another time: the answer to the customer names them.
  const request = { inviteeName: "Alex", inviteeEmail: "alex@example.invalid", inviteeTimezone: london, windows: [{ date: at(25).slice(0, 10), startMinute: 600, endMinute: 660 }] };
  const review = await post("events/tomas/visit-tomas/request/review", request);
  await post(`events/tomas/visit-tomas/request?nonce=${encodeURIComponent(review.nonce)}`, request);
  await settle("the request is acknowledged", () => letters("Alex").length === 1);
  const [waiting] = await (await r.api("/api/app/availability-requests")).json();
  await owner(`availability-requests/${waiting.id}/state`, { state: "closed" });
  await settle("the request is answered", () => letters("Alex").length === 2);
  for (const message of letters("Alex")) isFrom("tomas", message, "request for another time", { zone: false, place: false });

  // Nothing is sent twice, however often the queue runs.
  const sent = t.mail.length;
  for (let run = 0; run < 4; run++) { await r.scheduled(); await delay(250); }
  assert.equal(t.mail.length, sent);
  assert.equal(letters("Ines").length, 1, "nothing more after the stop");
}));

contract(["DATA-003", "NOTIFY-001"], "a booking moved in from the old scheduler gets no mail from Dial, followed to a new time or caught by the clinic's own reminder rule", async () => {
  const mail = [], r = await reportRuntime({ async interceptMail(request) { mail.push(await request.json()); } });
  r.release();
  try {
    const { booking, files } = sourceCalendar(), key = () => ({ idempotency_key: randomUUID() });
    const ok = async (tool, args) => { const answer = await r.privateTool(`dial.move_in.${tool}`, args, "dial:move-in"); assert.ok(!errorCode(answer), JSON.stringify(answer.result)); return answer.result.structuredContent; };
    const apply = async saved => {
      let step;
      for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await ok("apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() });
      assert.equal(step.state, "completed");
    };
    const list = [booking(1, 0), booking(2, 1)];
    await apply(await ok("prepare", { files: files(list), ...key() }));
    // The clinic already has a message for everyone who books this event.
    const { id: owner } = await r.db.prepare("SELECT operator_id AS id FROM operator_setup_identity").first();
    const { type } = await r.db.prepare("SELECT event_type_id AS type FROM bookings LIMIT 1").first();
    await r.db.prepare(`INSERT INTO workflow_rules (id,name,event_type_id,operator_id,enabled,enabled_at,subject,text,created_at,updated_at)
      VALUES ('rule','Before your visit',?,?,1,?,'Before your visit','Please arrive early.',?,?)`)
      .bind(type, owner, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z").run();
    // Somebody new books at the old scheduler and the first person moves there.
    Object.assign(list[0], { cancelled: true, movedTo: "soren-round0-1b" });
    list.push({ ...list[0], ref: "soren-round0-1b", day: booking(0, 4).day, cancelled: false, movedTo: undefined }, booking(3, 2));
    await apply(await ok("prepare", { files: files(list), ...key() }));
    const [difference] = (await ok("status", {})).openDifferences;
    await ok("settle", { bookingId: difference.bookingId, action: "follow", ...key() });
    for (let run = 0; run < 4; run++) { await r.scheduled(); await delay(250); }
    // The clock reaches the moved booking.
    const soon = new Date(Date.now() + 30 * 60_000).toISOString(), later = new Date(Date.now() + 75 * 60_000).toISOString();
    await r.db.prepare("UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=? WHERE booking_id=? AND is_current=1")
      .bind(soon, later, soon, later, difference.bookingId).run();
    for (let run = 0; run < 4; run++) { await r.scheduled(); await delay(250); }
    assert.deepEqual(mail.map(message => [message.personalizations[0].to[0].email, message.subject]), []);
    assert.equal(await r.db.prepare("SELECT count(*) AS n FROM delivery_outbox").first("n"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

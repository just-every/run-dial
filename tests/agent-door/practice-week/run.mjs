// One invented practice of two for a week, through the built Worker. An agent answers its mail and runs both diaries
// under the one open rule most companies have, and the owner says yes to what goes out in the practice's name.
// Linux with a C compiler, after `rer build`:
//   node tests/agent-door/practice-week/run.mjs [trace.jsonl]
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy } from "../../../modules/agent-door/conformance/crypto.mjs";
import { address, manageToken, movingClock, openDesk } from "../clinic-week/desk.mjs";
import { openPolicy } from "../open-policy.mjs";
import { ownerDesk } from "./owner.mjs";

movingClock();
const desk = await openDesk(process.argv[2]);
const { ok, write, call, web, book, letters, say, setClock, settle, runtime } = desk;
const { asked, waits, standing, takeBack } = ownerDesk(desk);
const london = "Europe/London", clinic = "2 Mill Lane, Room 1", video = "https://meet.example.com/idris";
const people = {
  nora: { name: "Nora Quist", zone: london, place: clinic },
  idris: { name: "Idris Vale", zone: "Europe/Madrid", place: video },
};
const events = {}, clients = {};
const did = answer => { assert.ok(answer.status < 300, `${answer.status} ${JSON.stringify(answer.body)}`); return answer.body; };

const reminder = ({ subject }) => subject.startsWith("Reminder");
/** Exactly these new letters for this client, reminders aside. Each names who sees them, in that person's zone and at their place. */
async function told(name, subjects, who) {
  await settle();
  const all = letters(name).filter(letter => !reminder(letter)), fresh = all.slice(clients[name] ?? 0);
  clients[name] = all.length;
  assert.deepEqual(fresh.map(({ subject }) => subject.split(":")[0]), subjects, `${name}: ${JSON.stringify(letters(name).map(({ subject }) => subject))}`);
  for (const { subject, text, calendar } of fresh) {
    const { name: host, zone, place } = people[who], other = people[who === "nora" ? "idris" : "nora"];
    assert.ok(text.includes(host) && text.includes(`(${zone})`), `${name} "${subject}" names ${host} in ${zone}:\n${text}`);
    if (!/cancel/iu.test(subject)) assert.ok(text.includes(place) && /\/manage\//u.test(text), `${name} "${subject}" gives ${place} and the private link:\n${text}`);
    assert.ok(!text.includes(other.place) && !calendar.includes(other.place), `${name} "${subject}" gives the other's place`);
    if (!/^Now with/u.test(subject)) assert.ok(!text.includes(other.name) && !calendar.includes(other.name), `${name} "${subject}" names ${other.name}`);
  }
  return fresh;
}
const silent = name => told(name, [], "nora");
const diary = async (person, more = {}) => (await ok("bookings.list", { person, limit: 500, ...more })).bookings;
const standingIn = async person => (await diary(person)).filter(row => row.state !== "cancelled");
const target = async id => { const row = await ok("bookings.read", { id }); return { id, occurrenceId: row.occurrence.id }; };
const from = (who, name, startAt, reference, more = {}) => ({ eventTypeId: events[who], startAt, inviteeTimezone: london, name, email: address(name), answers: {}, message: { reference }, idempotency_key: randomUUID(), ...more });

try {
  // Monday morning: one person sets the practice up, adds the second and turns mail on.
  setClock("2027-01-04T07:00:00Z", "Monday. Nora opens a Dial for two.");
  await runtime.adopt(openPolicy());
  const profile = (handle, { name, zone }) => ({ handle, name, timezone: zone, title: "Therapist", biography: "At Mill Lane.", focusAreas: [], socialProof: [] });
  await write("profile.save", profile("nora", people.nora));
  await write("people.add", profile("idris", people.idris));
  const weekdays = [1, 2, 3, 4, 5].map(weekday => ({ weekday, startMinute: 540, endMinute: 1020 }));
  for (const [who, { place }] of Object.entries(people)) {
    const link = place.startsWith("https:");
    events[who] = (await write("event.create", { person: who, slug: `visit-${who}`, title: "Mill Lane visit", description: "An hour with one of us.", durationMinutes: 60, color: "#275b83",
      locationType: link ? "fixed_link" : "in_person", locationLabel: link ? "Video call" : "At Mill Lane", locationValue: place, listed: true, alternativeRequestsEnabled: false,
      slotIncrementMinutes: 60, minimumNoticeMinutes: 0, bookingHorizonDays: 60, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, postBookingRedirect: null, questions: [], hours: { uses: "yours" } })).id;
    const [hours] = await ok("availability.list_schedules", { person: who });
    await write("availability.save_schedule", { id: hours.id, schedule: { name: hours.name, windows: weekdays, blockUsHolidays: false, reopenedHolidays: [], timeOff: [] } });
  }
  await write("delivery.check", {});
  for (const id of Object.values(events)) await write("event.publish", { id });
  await write("shared_pages.save", { handle: "mill-lane", slug: "visit", name: "Mill Lane", title: "Mill Lane visit", description: "Whoever is free first.", eventTypeIds: Object.values(events) });
  await runtime.adopt(autonomousPolicy());

  setClock("2027-01-04T08:00:00Z", "Two messages came in over the weekend. The first mail of its kind waits for Nora.");
  const ana = from("nora", "Ana", "2027-01-05T10:00:00.000Z", "helpdesk:1");
  const first = await asked("bookings.create", ana);
  assert.deepEqual([first.summary.recipients, (await standingIn("nora")).length], [[address("Ana")], 0]);
  await silent("Ana");
  await first.yes("once");
  const [anaLetter] = await told("Ana", ["Confirmed"], "nora");
  assert.ok(first.summary.text.startsWith(`Subject: ${anaLetter.subject}\n\n`), first.summary.text);
  // Yes to that one only: the next one waits again. This time she says yes to later ones too, and presses twice.
  const second = await asked("bookings.create", from("idris", "Ben", "2027-01-06T10:00:00.000Z", "helpdesk:2"));
  await Promise.all([second.yes("standing"), second.yes("standing")]);
  await told("Ben", ["Confirmed"], "idris");
  assert.deepEqual((await standing()).map(({ surface }) => surface), ["dial.booking.confirm"]);

  setClock("2027-01-04T10:00:00Z", "Later mail is answered without her. A second agent reads the same message.");
  const cora = await ok("bookings.create", from("idris", "Cora", "2027-01-05T14:00:00.000Z", "helpdesk:3"));
  assert.equal((await ok("bookings.create", from("nora", "Cora", "2027-01-05T15:00:00.000Z", "helpdesk:3"))).id, cora.id);
  await told("Cora", ["Confirmed"], "idris");
  // Clients on the page need nobody's yes. Two people are free at one time, so two of three get it.
  const rush = await Promise.all(["Dov", "Eli", "Fay"].map(async name => ({ name, ...await book("mill-lane/visit", name, "2027-01-07T11:00:00.000Z", london) })));
  const served = rush.filter(({ status }) => status < 300).map(({ name }) => name), gotBy = {};
  for (const who of Object.keys(people)) for (const row of await standingIn(who)) if (served.includes(row.inviteeName)) gotBy[row.inviteeName] = who;
  assert.deepEqual([served.length, new Set(Object.values(gotBy)).size], [2, 2]);
  for (const name of served) await told(name, ["Confirmed"], gotBy[name]);
  await silent(rush.find(({ status }) => status >= 300).name);
  const gil = did(await book("nora/visit-nora", "Gil", "2027-01-06T12:00:00.000Z", london));
  await told("Gil", ["Confirmed"], "nora");
  const choice = { startAt: "2027-01-06T13:00:00.000Z", inviteeTimezone: london }, link = `api/public/manage/${manageToken(gil.manageUrl)}/reschedule`;
  did(await web(link, { ...choice, nonce: did(await web(`${link}/selection`, choice)).nonce }));
  await told("Gil", ["Rescheduled"], "nora");

  setClock("2027-01-04T16:00:00Z", "Ana asks for another time. While Nora is away, a client takes it on the page.");
  const [anaRow] = await diary("nora", { query: "Ana" });
  const move = await asked("bookings.reschedule", { ...await target(anaRow.id), startAt: "2027-01-06T15:00:00.000Z", inviteeTimezone: london, reason: "You asked for the afternoon.", idempotency_key: randomUUID() });
  did(await book("nora/visit-nora", "Hal", "2027-01-06T15:00:00.000Z", london));
  await told("Hal", ["Confirmed"], "nora");
  assert.equal((await move.yes("standing")).state, "refused");
  await silent("Ana");
  assert.equal((await ok("bookings.read", { id: anaRow.id })).occurrence.startAt, ana.startAt);
  assert.deepEqual((await standing()).map(({ surface }) => surface), ["dial.booking.confirm"], "a move that did not happen leaves no lasting yes");

  setClock("2027-01-05T06:55:00Z", "Tuesday. Idris is ill. The agent closes two days at once and learns who still has a visit.");
  await runtime.adopt(autonomousPolicy());
  const closed = await write("availability.save_closures", { person: "idris", blockUsHolidays: false, reopenedHolidays: [], timeOff: [{ startDate: "2027-01-05", endDate: "2027-01-06" }] });
  assert.deepEqual(closed.visitsInClosedTime.map(({ startAt }) => startAt).sort(), ["2027-01-05T14:00:00.000Z", "2027-01-06T10:00:00.000Z"]);
  assert.ok((await book("idris/visit-idris", "Ivy", "2027-01-05T09:00:00.000Z", london)).status >= 400, "nobody books a closed day");
  // Nora takes both visits. One keeps its time; hers is taken then, so the other moves an hour.
  const hand = async (name, startAt) => { const [row] = await diary("idris", { query: name }); return { ...await target(row.id), startAt, inviteeTimezone: london, toEventTypeId: events.nora, reason: "Idris is ill.", idempotency_key: randomUUID() }; };
  const over = await asked("bookings.reschedule", await hand("Cora", "2027-01-05T14:00:00.000Z"));
  assert.match(over.summary.text, /now with Nora Quist instead of Idris Vale/u);
  await over.yes("standing");
  await told("Cora", ["Now with Nora Quist"], "nora");
  await ok("bookings.reschedule", await hand("Ben", "2027-01-06T11:00:00.000Z"));
  await told("Ben", ["Now with Nora Quist"], "nora");
  assert.deepEqual((await standingIn("idris")).filter(({ occurrence }) => occurrence.startAt < "2027-01-07"), []);

  setClock("2027-01-05T17:00:00Z", "Ben cancels by phone. That is another kind of mail, so it asks for itself.");
  const [ben] = await diary("nora", { query: "Ben" });
  const cancel = await asked("bookings.cancel", { ...await target(ben.id), reason: "You rang to cancel.", idempotency_key: randomUUID() });
  await cancel.yes("once");
  await told("Ben", ["Booking cancelled"], "nora");

  setClock("2027-01-06T08:30:00Z", "Wednesday. Nora takes her lasting yes for bookings back.");
  await runtime.adopt(autonomousPolicy());
  await takeBack("dial.booking.confirm");
  const jon = from("nora", "Jon", "2027-01-08T10:00:00.000Z", "helpdesk:4");
  await (await asked("bookings.create", jon)).no();
  await silent("Jon");
  assert.equal((await diary("nora", { query: "Jon" })).length, 0);
  // Idris is back a day early: opening time on a public page is judged as a live change.
  await write("availability.save_closures", { person: "idris", blockUsHolidays: false, reopenedHolidays: [], timeOff: [{ startDate: "2027-01-05", endDate: "2027-01-05" }] });

  setClock("2027-01-07T08:30:00Z", "Thursday. The company names customer mail in its own rules.");
  await runtime.adopt(openPolicy());
  await ok("bookings.create", { ...jon, idempotency_key: randomUUID() });
  await told("Jon", ["Confirmed"], "nora");
  assert.equal(await waits(), 0);

  for (const [instant, happened] of [["2027-01-07T12:30:00Z", "Thursday midday."], ["2027-01-08T09:10:00Z", "Friday."], ["2027-01-08T18:00:00Z", "Friday evening."]]) {
    setClock(instant, happened);
    await runtime.adopt(openPolicy());
    await settle();
    for (const who of Object.keys(people)) for (const row of await standingIn(who)) if (!row.attendance && row.occurrence.endAt < new Date().toISOString())
      await write("bookings.attendance", { id: row.id, occurrenceId: row.occurrence.id, status: "attended", note: `${people[who].name} said so`, previousMarkedAt: null });
  }
  // What each client got in all: every change once, and at most the day-before and the hour-before reminder.
  for (const name of Object.keys(clients)) {
    await told(name, [], "nora");
    const reminders = letters(name).filter(reminder);
    assert.ok(reminders.length <= 2 && new Set(reminders.map(({ at }) => at.slice(0, 13))).size === reminders.length, `${name} is reminded twice at once`);
    say(`${name}: ${letters(name).map(({ at, subject, text }) => `${at.slice(5, 16)} ${subject}${reminder({ subject }) ? ` (${text.match(/Nora|Idris/u)[0]})` : ""}`).join(" | ")}`);
  }
  for (const who of Object.keys(people)) {
    const rows = await standingIn(who);
    for (const [index, row] of rows.entries()) for (const other of rows.slice(index + 1))
      assert.ok(row.occurrence.endAt <= other.occurrence.startAt || row.occurrence.startAt >= other.occurrence.endAt, `${who} is sold ${row.occurrence.startAt} twice`);
    say(`${who}: ${rows.map(row => `${row.occurrence.startAt.slice(5, 16)} ${row.inviteeName}${row.attendance ? " came" : ""}`).join(", ")}`);
  }

  setClock("2027-01-08T18:10:00Z", "Nora stops her agents for the weekend.");
  await runtime.stop();
  assert.ok((await call("bookings.create", from("nora", "Kim", "2027-01-11T10:00:00.000Z", "helpdesk:5"))).error);
  await silent("Kim");
  say(`Mail to Nora: ${JSON.stringify(desk.mail.filter(({ to }) => to === runtime.email).map(({ at, subject }) => `${at.slice(5, 16)} ${subject}`))}`);
  say(`Refused or held calls: ${JSON.stringify(desk.refused)}`);
} finally {
  await runtime.close();
}

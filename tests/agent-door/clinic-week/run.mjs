// One invented clinic of three people for a week, through the built Worker: the first moves in from Calendly,
// two more are added, one page is shared, an agent books, moves and cancels, and customers use their own links.
// Linux with a C compiler, after `rer build`:
//   node tests/agent-door/clinic-week/run.mjs [trace.jsonl]
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bookings as source, capture } from "../../move-in/clinic/company.mjs";
import { address, manageToken, movingClock, openDesk } from "./desk.mjs";

movingClock();
const desk = await openDesk(process.argv[2]);
const { ok, write, call, web, book, letters, say, setClock, settle } = desk;
const key = () => ({ idempotency_key: randomUUID() });
const old = source.filter(item => item.host === "zoe" || item.type === "review").map(item => ({ ...item }));
const find = ref => old.find(item => item.ref === ref);
const files = state => capture("zoe", old, state).map(({ name, bytes }) => ({ name, text: bytes.toString("utf8") }));
/** With several people the move is named for the first of them; on a Dial of one nobody is named. */
const into = {};
const moveIn = async state => {
  const saved = await write("move_in.prepare", { files: files(state), ...into });
  let step;
  for (let n = 0; n < 40 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint });
  assert.equal(step.state, "completed");
  return saved;
};
const held = async (args = {}) => (await ok("bookings.list", { limit: 500, ...args })).bookings;

/** Everybody the old scheduler serves. Dial must never write to any of them. */
const movedInAddresses = () => new Set(old.flatMap(item => [item.email, ...(item.guests ?? [])]));
const people = {
  zoe: { name: "Zoë Åkesson", zone: "Europe/London" },
  amir: { name: "Amir Haddad", zone: "America/New_York", place: "14 Cedar Row, Studio B" },
  bea: { name: "Beata Zając", zone: "Europe/Warsaw", place: "https://meet.example.com/beata" },
};
const seen = {};
/** Exactly these new letters for this customer, each naming the person seen, their zone and place, and nobody else. */
async function told(name, subjects, who, { link = true } = {}) {
  await settle();
  const fresh = letters(name).slice(seen[name] ?? 0);
  seen[name] = letters(name).length;
  assert.deepEqual(fresh.map(letter => letter.subject.split(":")[0]), subjects, `${name}: ${JSON.stringify(letters(name).map(letter => letter.subject))}`);
  const person = people[who], others = Object.entries(people).filter(([id]) => id !== who);
  for (const letter of fresh) {
    assert.ok(letter.text.includes(person.name), `${name} "${letter.subject}" names ${person.name}:\n${letter.text}`);
    assert.ok(letter.text.includes(`(${person.zone})`), `${name} "${letter.subject}" shows ${person.zone}:\n${letter.text}`);
    if (!/cancel/iu.test(letter.subject)) assert.ok(letter.text.includes(person.place), `${name} "${letter.subject}" gives ${person.place}:\n${letter.text}`);
    for (const [, other] of others) {
      assert.ok(!letter.text.includes(other.name) && !letter.calendar.includes(other.name), `${name} "${letter.subject}" names ${other.name}`);
      if (other.place) assert.ok(!letter.text.includes(other.place) && !letter.calendar.includes(other.place), `${name} gets ${other.name}'s place`);
    }
    if (link && !/cancel/iu.test(letter.subject)) assert.match(letter.text, /\/manage\//u, `${name} "${letter.subject}" carries the private link`);
  }
  return fresh;
}
const linkIn = letter => letter.text.match(/https?:\/\/[^\s)]+\/manage\/[\w.~-]+/u)[0];

try {
  setClock("2027-01-04T06:35:00Z", "Monday. Zoë's calendar is saved from the old scheduler.");
  const first = await moveIn();
  say(`arriving ${first.bookings.arriving}, not held ${first.notHeld.length}`);
  setClock("2027-01-04T07:00:00Z", "At the old scheduler one books, one moves and one cancels; then its event types go off.");
  old.push({ ...find("zoe-2"), ref: "zoe-90", name: "Freja Holm", email: "freja@example.com", day: "2027-01-08", time: "17:00", guests: [] });
  const move = (ref, next, day, time) => { const item = find(ref); Object.assign(item, { cancelled: true, movedTo: next }); old.push({ ...item, ref: next, day, time, cancelled: false, movedTo: undefined }); };
  move("zoe-7", "zoe-7b", "2027-01-08", "15:00");
  const gone = old.find(item => item.host === "zoe" && item.ref === "zoe-9");
  gone.cancelled = true;
  setClock("2027-01-04T07:12:00Z", "The last capture.");
  await moveIn({ capturedAt: new Date().toISOString() });
  const settleDifferences = async () => {
    const { openDifferences } = await ok("move_in.status", {});
    for (const { bookingId, kind } of openDifferences) await write("move_in.settle", { bookingId, action: { moved: "follow", cancelled: "release" }[kind] });
    return openDifferences.map(item => item.kind).sort();
  };
  assert.deepEqual(await settleDifferences(), ["cancelled", "moved"]);

  // Zoë's page and the two who join.
  const before = await ok("profile.get");
  const zoeHandle = before.handle;
  await write("profile.save", { handle: zoeHandle, name: people.zoe.name, timezone: people.zoe.zone, title: "Physiotherapist", biography: "Physiotherapy at Larkmere.", focusAreas: [], socialProof: [] });
  const person = (handle, detail) => ({ handle, name: detail.name, timezone: detail.zone, title: "Clinician", biography: "At Larkmere.", focusAreas: [], socialProof: [] });
  await write("people.add", person("amir", people.amir));
  await write("people.add", person("bea", people.bea));
  into.person = zoeHandle;
  people.zoe.place = "2 Larkmere Yard, Room 1";
  const weekdays = Array.from({ length: 5 }, (_, day) => ({ weekday: day + 1, startMinute: 9 * 60, endMinute: 17 * 60 }));
  const events = {}, handles = { zoe: zoeHandle, amir: "amir", bea: "bea" };
  for (const who of Object.keys(people)) {
    const { place } = people[who], web_ = place.startsWith("https:");
    const { id } = await write("event.create", { person: handles[who], slug: `visit-${who}`, title: "Clinic visit", description: "A visit at Larkmere.", durationMinutes: 30, color: "#dcab3c",
      locationType: web_ ? "fixed_link" : "in_person", locationLabel: web_ ? "Video call" : "In the clinic", locationValue: place, listed: true, alternativeRequestsEnabled: false,
      slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 60, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, postBookingRedirect: null, questions: [], hours: { uses: "yours" } });
    events[who] = id;
    if (who === "zoe") continue;
    const [hours] = await ok("availability.list_schedules", { person: who });
    await write("availability.save_schedule", { id: hours.id, schedule: { name: hours.name, windows: weekdays, blockUsHolidays: false, reopenedHolidays: [], timeOff: [] } });
  }
  await write("delivery.check", {});
  for (const id of Object.values(events)) await write("event.publish", { id });
  const page = await write("shared_pages.save", { handle: "larkmere", slug: "visit", name: "Larkmere Clinic", title: "Clinic visit", description: "Whoever is free first.", eventTypeIds: Object.values(events) });
  assert.ok(page.people.every(row => row.offered), JSON.stringify(page.people));
  const starts = async (who, week = "2027-01-04") => (await ok("availability.slots", { eventTypeId: events[who], week, inviteeTimezone: "UTC" })).slots.map(slot => slot.startAt);
  const shared = async (week = "2027-01-04") => (await web(`api/public/book/larkmere/visit/availability?week=${week}&timezone=UTC`)).body.slots.map(slot => slot.startAt);

  setClock("2027-01-04T07:30:00Z", "Dial is open.");
  // Calls that need a person and name none.
  for (const [tool, args] of [["bookings.list", {}], ["profile.get", {}], ["availability.get_hours", {}], ["reports.scheduling", {}], ["bookings.changes", {}], ["event.list", {}], ["bookings.outcomes", { installationId: "a", opportunityId: "b" }]]) {
    const { error, why } = await call(tool, args);
    say(`${tool} without person: ${error} ${why?.message ?? ""}`);
  }
  // Nobody is offered a time the old scheduler has given away.
  const movedIn = (await held({ person: zoeHandle })).filter(row => row.imported && row.state !== "cancelled");
  const zoeFree = await starts("zoe");
  for (const row of movedIn) for (const slot of zoeFree) {
    const end = new Date(Date.parse(slot) + 30 * 60000).toISOString();
    assert.ok(slot >= row.occurrence.endAt || end <= row.occurrence.startAt, `zoe offers ${slot} over a moved-in booking at ${row.occurrence.startAt}`);
  }

  const at = (who, day, utc) => `${day}T${utc}:00.000Z`;
  const agentBook = (who, name, startAt, zone = "Europe/London", extra = {}) => write("bookings.create", { eventTypeId: events[who], startAt, inviteeTimezone: zone, name, email: address(name), answers: {}, ...extra });
  const ana = await agentBook("zoe", "Ana", at("zoe", "2027-01-06", "14:00"));
  say(`agent answer: ${JSON.stringify(ana)}`);
  await told("Ana", ["Confirmed"], "zoe");
  const listed = await ok("delivery.list", { id: ana.id });
  assert.equal(listed.deliveries.find(row => row.id === ana.notices.deliveryId).state, "succeeded");
  const ben = await agentBook("amir", "Ben", at("amir", "2027-01-06", "15:00"));
  await told("Ben", ["Confirmed"], "amir");
  await agentBook("bea", "Cy", at("bea", "2027-01-06", "10:00"));
  await told("Cy", ["Confirmed"], "bea");

  const did = answer => { assert.ok(answer.status < 300, `${answer.status} ${JSON.stringify(answer.body)}`); return answer.body; };
  const dee = did(await book(`amir/visit-amir`, "Dee", at("amir", "2027-01-07", "15:00"), "America/New_York"));
  await told("Dee", ["Confirmed"], "amir");

  // Three want one time on the shared page; a fourth is refused. Each is told about whoever they got.
  const trio = at("any", "2027-01-07", "14:00");
  const rush = await Promise.all(["Eli", "Fay", "Gil", "Hal"].map(name => book("larkmere/visit", name, trio, "Europe/London").then(answer => ({ name, ...answer }))));
  say(`rush ${JSON.stringify(rush.map(item => [item.name, item.status, item.body.error?.code ?? ""]))}`);
  const whose = async name => {
    for (const who of Object.keys(people)) {
      const rows = (await held({ person: handles[who], query: name })).filter(row => row.inviteeEmail === address(name));
      if (rows.length) return { who, row: rows[0] };
    }
  };
  const got = {};
  for (const { name, status } of rush) if (status < 300) got[name] = await whose(name);
  say(`shared: ${JSON.stringify(Object.entries(got).map(([name, value]) => [name, value.who]))}`);
  assert.equal(new Set(Object.values(got).map(value => value.who)).size, Object.keys(got).length, "nobody is sold one time twice");
  for (const [name, { who }] of Object.entries(got)) await told(name, ["Confirmed"], who);
  assert.ok(!(await shared()).includes(trio));

  // The shared page at a time a moved-in booking holds: only the others can take it.
  const theirs = movedIn.find(row => row.occurrence.startAt === "2027-01-06T13:00:00.000Z" || row.occurrence.startAt === "2027-01-06T15:00:00.000Z") ?? movedIn[0];
  say(`moved-in time used: ${theirs.occurrence.startAt}`);
  const direct = await book(`${zoeHandle}/visit-zoe`, "Ivy", theirs.occurrence.startAt, "Europe/London");
  assert.ok(direct.status >= 400, "a moved-in booking's time must not sell again on their page");
  const through = await book("larkmere/visit", "Jo", theirs.occurrence.startAt, "Europe/London");
  if (through.status < 300) {
    const value = await whose("Jo");
    assert.notEqual(value.who, "zoe", "the shared page must not sell a moved-in time again");
    await told("Jo", ["Confirmed"], value.who);
  }
  say(`shared at moved-in time: ${through.status}`);
  // A moved-in customer asks the agent to change their booking.
  const asked = await call("bookings.cancel", { id: theirs.id, occurrenceId: theirs.occurrence.id, reason: "Asked by phone", ...key() });
  assert.equal(asked.error, "moved_in_booking", JSON.stringify(asked.why));
  say(`moved-in cancel: ${asked.why?.message} ${asked.why?.next ?? ""}`);

  setClock("2027-01-05T09:00:00Z", "Tuesday. The agent moves Ana and cancels Ben; Dee and Cy use their own links.");
  const target = async id => { const row = await ok("bookings.read", { id }); return { id, occurrenceId: row.occurrence.id }; };
  const anaMoved = await write("bookings.reschedule", { ...await target(ana.id), startAt: at("zoe", "2027-01-07", "16:00"), inviteeTimezone: "Europe/London", reason: "Zoë asked" });
  say(`move answer: ${JSON.stringify(anaMoved.notices)}`);
  await told("Ana", ["Rescheduled"], "zoe");
  const benGone = await write("bookings.cancel", { ...await target(ben.id), reason: "Called in sick" });
  say(`cancel answer: ${JSON.stringify(benGone.notices)}`);
  await told("Ben", ["Booking cancelled"], "amir");
  const deeToken = manageToken(dee.manageUrl);
  const shift = async (token, startAt, zone) => {
    const choice = { startAt, inviteeTimezone: zone }, selected = did(await web(`api/public/manage/${token}/reschedule/selection`, choice));
    return did(await web(`api/public/manage/${token}/reschedule`, { ...choice, nonce: selected.nonce }));
  };
  await shift(deeToken, at("amir", "2027-01-07", "17:00"), "America/New_York");
  await told("Dee", ["Rescheduled"], "amir");
  const cyLink = linkIn(letters("Cy")[0]);
  did(await web(`api/public/manage/${manageToken(cyLink)}/cancel`, { reason: "Travelling" }));
  await told("Cy", ["Booking cancelled"], "bea");
  // A shared-page customer moves: they stay with the same person.
  const [mover, { who: movedWho }] = Object.entries(got)[0];
  await shift(manageToken(linkIn(letters(mover)[0])), at(movedWho, "2027-01-08", movedWho === "bea" ? "09:00" : "14:00"), "Europe/London");
  await told(mover, ["Rescheduled"], movedWho);
  assert.equal((await whose(mover)).who, movedWho);

  // Beata takes Friday off.
  await write("availability.save_closures", { person: "bea", blockUsHolidays: false, reopenedHolidays: [], timeOff: [{ startDate: "2027-01-08", endDate: "2027-01-08" }] });
  assert.ok(!(await starts("bea")).some(slot => slot.startsWith("2027-01-08")));
  assert.ok((await starts("amir")).some(slot => slot.startsWith("2027-01-08")));

  setClock("2027-01-05T19:00:00Z", "Tuesday evening. A moved-in customer moves and another cancels at the old scheduler.");
  move("zoe-12", "zoe-12b", "2027-01-27", "17:00");
  const off = old.find(item => item.ref === "zoe-14");
  off.cancelled = true;
  await moveIn({ capturedAt: new Date().toISOString() });
  say(`differences: ${JSON.stringify(await settleDifferences())}`);
  const anaAgain = await write("bookings.reschedule", { ...await target(ana.id), startAt: at("zoe", "2027-01-08", "10:00"), inviteeTimezone: "Europe/London" });
  await told("Ana", ["Rescheduled"], "zoe");
  assert.ok(anaAgain.notices.queued);

  for (const [instant, text] of [["2027-01-05T23:00:00Z", "Tuesday night."], ["2027-01-06T10:30:00Z", "Wednesday."], ["2027-01-06T18:00:00Z", "Wednesday evening."], ["2027-01-07T10:30:00Z", "Thursday."], ["2027-01-07T18:30:00Z", "Thursday evening."], ["2027-01-08T19:00:00Z", "Friday evening."]]) {
    setClock(instant, text);
    await settle();
    // The host says who came; the agent records it.
    for (const who of Object.keys(people)) for (const row of await held({ person: handles[who] })) if (row.state !== "cancelled" && !row.attendance && row.occurrence.endAt < new Date().toISOString())
      await write("bookings.attendance", { id: row.id, occurrenceId: row.occurrence.id, status: "attended", note: `${people[who].name} said so`, previousMarkedAt: null });
  }
  const served = movedInAddresses();
  assert.deepEqual(desk.mail.filter(letter => served.has(letter.to)).map(letter => [letter.to, letter.subject]), [], "Dial must not write to anybody the old scheduler serves");
  // After the changes above, each standing booking made more than a day ahead was reminded once, about its own person.
  const reminded = { Ana: "zoe", Ben: null, Cy: null, Dee: "amir", ...Object.fromEntries(Object.entries(got).map(([name, value]) => [name, value.who])), Jo: null };
  for (const [name, who] of Object.entries(reminded)) {
    const rest = letters(name).slice(seen[name] ?? 0);
    assert.deepEqual(rest.map(letter => letter.subject.split(":")[0]), who ? ["Reminder"] : [], `${name}: ${JSON.stringify(letters(name).map(letter => letter.subject))}`);
    if (!who) continue;
    assert.ok(rest[0].text.includes(`Host: ${people[who].name}`) && rest[0].text.includes(people[who].place) && rest[0].text.includes("/manage/"), rest[0].text);
  }
  // The operators' copies say whose each booking is.
  const operator = desk.mail.filter(letter => letter.to === desk.runtime.email);
  for (const letter of operator) assert.ok(Object.values(people).some(person => letter.text.includes(person.name)), letter.text);
  for (const who of Object.keys(people)) {
    const rows = await held({ person: handles[who] }), standing = rows.filter(row => row.state !== "cancelled");
    for (const made of standing.filter(row => !row.imported)) for (const other of standing) if (other.id !== made.id)
      assert.ok(made.occurrence.endAt <= other.occurrence.startAt || made.occurrence.startAt >= other.occurrence.endAt, `${who} is sold ${made.occurrence.startAt} twice`);
    const report = await ok("reports.scheduling", { person: handles[who] });
    say(`${who}: ${rows.length} rows, ${standing.length} standing, ${report.tiles.find(tile => tile.key === "attendance").count} visits attended`);
  }
  const changes = await ok("bookings.changes", { person: zoeHandle, after: "2027-01-04T00:00:00.000Z", limit: 100 });
  say(`zoe changes: ${JSON.stringify(changes.changes.map(change => [change.type, change.booking.invitee.name]))}`);
  say(`operator mail: ${JSON.stringify([...new Set(desk.mail.filter(letter => !letter.to.endsWith("@example.invalid")).map(letter => letter.to + " | " + letter.subject))])}`);
  say(`Refused calls: ${JSON.stringify(desk.refused)}`);
} finally {
  await desk.runtime.close();
}

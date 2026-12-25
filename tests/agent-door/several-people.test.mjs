import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const eastern = "America/New_York", pacific = "America/Los_Angeles";
/** An hour on the wall clock in a zone. */
function at(date, hour, zone) {
  const guess = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`);
  const shown = Date.parse(new Date(guess).toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T") + "Z");
  return new Date(2 * guess - shown).toISOString();
}
const weekdays = Array.from({ length: 5 }, (_, day) => ({ weekday: day + 1, startMinute: 9 * 60, endMinute: 17 * 60 }));
// The clinic week starts on the Monday at least a week from now.
const monday = new Date();
monday.setUTCDate(monday.getUTCDate() + 7 + (8 - monday.getUTCDay()) % 7);
const [mon, tue, wed, thu, fri] = weekdays.map((_, day) => new Date(monday.getTime() + day * 86_400_000).toISOString().slice(0, 10));

contract(["TEAM-001", "AGENT-001"], "an agent sets up two people in one Dial, and a week of bookings, a day off and a race for one time never touch the other person", async () => {
  const mail = [], r = await reportRuntime({ async interceptMail(request) { mail.push(await request.json()); } });
  r.release();
  const scopeOf = tool => ({ "availability.slots": "dial:availability", "bookings.create": "dial:book", "bookings.reschedule": "dial:reschedule", "bookings.cancel": "dial:cancel" })[tool]
    ?? (/\.(save|add|remove|create|publish|check)/.test(tool) ? "dial:write" : "dial:read");
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, scopeOf(tool));
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const refused = async (tool, args, code) => { const answer = await call(tool, args); assert.equal(errorCode(answer), code, tool); return answer.result._meta["com.runeditrun/error"]; };
  let visitors = 0;
  const visit = (path, body) => r.request(`${r.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors}` } });
  const did = async response => { const body = await response.json(); assert.ok(response.ok, JSON.stringify(body)); return body; };
  const book = async (page, name, startAt, zone) => {
    const choice = { startAt, inviteeTimezone: zone }, { nonce } = await did(await visit(`book/${page}/selection`, choice));
    return visit(`book/${page}/confirm`, { ...choice, nonce, name, email: `${name.toLowerCase()}@example.invalid`, answers: {} });
  };
  const person = (handle, name, timezone) => ({ handle, name, timezone, title: "Physiotherapist", biography: "Sports injuries and recovery.", focusAreas: [], socialProof: [] });
  const starts = async id => (await ok("availability.slots", { eventTypeId: id, week: mon })).slots.map(slot => slot.startAt);
  try {
    // From nothing: the first person, then a second in another zone. Until then nobody has to be named.
    await write("profile.save", person("rosa", "Rosa Lind", eastern));
    assert.deepEqual(await ok("event.list"), []);
    const tomas = await write("people.add", person("tomas", "Tomas Okoro", pacific));
    assert.equal(errorCode(await call("people.add", { ...person("rosa", "Rosa Two", pacific), idempotency_key: randomUUID() })), "handle_taken");
    const { people } = await refused("event.list", {}, "person_required");
    assert.deepEqual(people.map(({ handle, timezone }) => [handle, timezone]), [["rosa", eastern], ["tomas", pacific]]);
    for (const [tool, args] of [["bookings.list", {}], ["availability.get_hours", {}], ["reports.scheduling", {}], ["bookings.changes", {}], ["availability.get_limits", { scope: "host" }]])
      await refused(tool, args, "person_required");
    await refused("event.list", { person: "nobody" }, "person_not_found");

    const visitOf = {};
    for (const who of ["rosa", "tomas"]) {
      const { id } = await write("event.create", { ...eventInput(`visit-${who}`), title: `Visit with ${who}`, availability: undefined, hours: { uses: "yours" }, person: who });
      const [hours] = await ok("availability.list_schedules", { person: who });
      await write("availability.save_schedule", { id: hours.id, schedule: { name: hours.name, windows: weekdays, blockUsHolidays: false, reopenedHolidays: [], timeOff: [] } });
      visitOf[who] = id;
    }
    await write("delivery.check", {});
    for (const id of Object.values(visitOf)) assert.match((await write("event.publish", { id })).bookingUrl, id === visitOf.rosa ? /\/book\/rosa\/visit-rosa$/ : /\/book\/tomas\/visit-tomas$/);
    assert.equal((await r.request(`${r.origin}/book/rosa/visit-tomas`)).status, 404, "nobody's page shows another person's event");
    const free = { rosa: await starts(visitOf.rosa), tomas: await starts(visitOf.tomas) };
    assert.deepEqual([free.rosa[0], free.tomas[0]], [at(mon, 9, eastern), at(mon, 9, pacific)]);

    // The hand-made diary. Noon in New York is nine in Los Angeles, so Cleo and Dov come at the same moment.
    const diary = { rosa: { Ada: at(mon, 9, eastern), Bo: at(mon, 10, eastern), Cleo: at(tue, 12, eastern), Eve: at(thu, 9, eastern), Finn: at(fri, 16, eastern) },
      tomas: { Dov: at(tue, 9, pacific), Gus: at(mon, 9, pacific), Hana: at(wed, 11, pacific), Ivo: at(thu, 15, pacific), Jun: at(fri, 10, pacific) } };
    const manage = {};
    for (const [who, list] of Object.entries(diary)) for (const [name, startAt] of Object.entries(list)) {
      // The agent takes Finn and Jun by phone; everybody else uses the page.
      if (["Finn", "Jun"].includes(name)) await write("bookings.create", { eventTypeId: visitOf[who], startAt, inviteeTimezone: eastern, name, email: `${name.toLowerCase()}@example.invalid`, answers: {} });
      else manage[name] = new URL((await did(await book(`${who}/visit-${who}`, name, startAt, eastern))).manageUrl).pathname.slice(1);
    }
    // Bo moves to Wednesday, Ivo cancels, and Rosa takes Friday off after Finn has moved to Thursday.
    const moved = { startAt: at(wed, 14, eastern), inviteeTimezone: eastern };
    const { nonce } = await did(await visit(`${manage.Bo}/reschedule/selection`, moved));
    await did(await visit(`${manage.Bo}/reschedule`, { ...moved, nonce }));
    diary.rosa.Bo = moved.startAt;
    await did(await visit(`${manage.Ivo}/cancel`, { reason: "Feeling better" }));
    delete diary.tomas.Ivo;
    const finn = (await ok("bookings.list", { person: "rosa", query: "Finn" })).bookings[0];
    diary.rosa.Finn = at(thu, 13, eastern);
    await write("bookings.reschedule", { id: finn.id, occurrenceId: finn.occurrence.id, startAt: diary.rosa.Finn, inviteeTimezone: eastern });
    await write("availability.save_closures", { person: "rosa", blockUsHolidays: false, reopenedHolidays: [], timeOff: [{ startDate: fri, endDate: fri }] });
    // Two people ask for one time of Tomas at once. Exactly one gets it, and Rosa stays free then.
    const wanted = at(wed, 12, pacific), race = await Promise.all(["Kai", "Lea"].map(name => book("tomas/visit-tomas", name, wanted, eastern)));
    assert.deepEqual(race.map(response => response.status).sort(), [201, 409]);
    diary.tomas[race[0].ok ? "Kai" : "Lea"] = wanted;

    for (const [who, list] of Object.entries(diary)) {
      const { bookings, person: named } = await ok("bookings.list", { person: who, state: undefined, fromDate: mon, throughDate: fri });
      assert.equal(named.handle, who);
      assert.deepEqual(Object.fromEntries(bookings.filter(booking => booking.state !== "cancelled").map(booking => [booking.inviteeName, booking.occurrence.startAt]).sort()), Object.fromEntries(Object.entries(list).sort()), who);
      // Free is everything that was free, less this person's own diary and own day off.
      const taken = new Set(Object.values(list)), off = who === "rosa" ? [at(fri, 0, eastern), at(fri, 23, eastern)] : ["", ""];
      assert.deepEqual(await starts(visitOf[who]), free[who].filter(start => !taken.has(start) && !(start >= off[0] && start <= off[1])), who);
      const created = (await ok("reports.scheduling", { person: who })).tiles.find(tile => tile.key === "created");
      assert.equal(created.count, who === "rosa" ? 5 : 6, `${who}'s report counts only their own bookings`);
    }
    // Every message names the person seen and their zone, never the other.
    const letters = name => mail.filter(({ personalizations }) => personalizations[0].to[0].email === `${name}@example.invalid`)
      .map(({ subject, content }) => ({ subject, text: content.map(part => part.value).join(" ") }));
    const last = { ada: "Confirmed", bo: "Rescheduled", cleo: "Confirmed", eve: "Confirmed", dov: "Confirmed", gus: "Confirmed", hana: "Confirmed", ivo: "Booking cancelled" };
    const arrived = () => Object.entries(last).every(([name, subject]) => letters(name).at(-1)?.subject.startsWith(subject));
    for (let tries = 0; tries < 20 && !arrived(); tries++) { await r.scheduled(); await delay(250); }
    for (const [name, subject] of Object.entries(last)) {
      const [host, zone, other] = ["ada", "bo", "cleo", "eve"].includes(name) ? ["Rosa Lind", eastern, "Tomas Okoro"] : ["Tomas Okoro", pacific, "Rosa Lind"], theirs = letters(name);
      assert.ok(theirs.at(-1)?.subject.startsWith(subject), `${name} ${theirs.map(letter => letter.subject)}`);
      for (const { text } of theirs) assert.ok(text.includes(host) && text.includes(`(${zone})`) && !text.includes(other), name);
    }

    // One page over both. Rosa has five ahead and Tomas five, so the first shared booking goes to the first of them, the next to the other.
    const page = await write("shared_pages.save", { handle: "clinic", slug: "visit", name: "Harbor Clinic", title: "Clinic visit", description: "See whoever is free first.", eventTypeIds: Object.values(visitOf) });
    assert.deepEqual(page.people.map(({ handle, offered }) => [handle, offered]).sort(), [["rosa", true], ["tomas", true]]);
    assert.equal(errorCode(await call("people.add", { ...person("clinic", "Una", pacific), idempotency_key: randomUUID() })), "handle_taken");
    assert.match(await (await r.request(`${r.origin}/book/clinic/visit`)).text(), /Harbor Clinic/);
    const short = await r.request(`${r.origin}/book/clinic`, { redirect: "manual" });
    assert.deepEqual([short.status, short.headers.get("location")], [302, "/book/clinic/visit"], "the handle alone leads to the page");
    const shared = async () => (await did(await r.request(`${r.origin}/api/public/book/clinic/visit/availability?week=${mon}`))).slots.map(slot => slot.startAt);
    const either = [...new Set([...await starts(visitOf.rosa), ...await starts(visitOf.tomas)])].sort();
    assert.deepEqual(await shared(), either, "a time is offered when at least one of them is free");
    // At six in the evening in New York only the one on the Pacific coast works. The details step opens in the page's own zone and names nobody.
    const evening = { startAt: at(thu, 18, eastern), inviteeTimezone: eastern }, chosen = await did(await visit("book/clinic/visit/selection", evening));
    const details = await did(await r.request(`${r.origin}/api/public/book/clinic/visit/selection?${new URLSearchParams({ nonce: chosen.nonce, ...evening })}`));
    assert.deepEqual([details.selection.hostTimezone, details.host.handle], [details.host.timezone, "clinic"]);
    // Both are free at two in New York on Tuesday. Three people want it at once: two are seen, one by each, and one is told no.
    const both = at(tue, 14, eastern), rush = await Promise.all(["Mia", "Noa", "Oli"].map(name => book("clinic/visit", name, both, eastern)));
    assert.deepEqual(rush.map(response => response.status).sort(), [201, 201, 409]);
    assert.ok(!(await shared()).includes(both));
    const given = {};
    for (const who of ["rosa", "tomas"]) {
      const taken = (await ok("bookings.list", { person: who, fromDate: tue, throughDate: tue })).bookings.filter(({ occurrence }) => occurrence.startAt === both);
      assert.equal(taken.length, 1, `${who} has the time once`);
      given[who] = taken[0].inviteeName;
      assert.match((await ok("bookings.read", { id: taken[0].id })).history[0].reason, new RegExp(`${who === "rosa" ? "Rosa Lind" : "Tomas Okoro"} has the fewest bookings ahead of those free`));
      await write("bookings.cancel", { id: taken[0].id, occurrenceId: taken[0].occurrence.id, reason: "Clinic closed" });
    }
    assert.notEqual(given.rosa, given.tomas);
    // The receipt opens at the shared address, whoever has the booking.
    const receipt = await rush.find(response => response.ok).json();
    assert.equal((await r.request(`${r.origin}/book/clinic/visit/confirmed?token=${new URL(receipt.manageUrl).pathname.split("/").at(-1)}`)).status, 200);
    await write("shared_pages.remove", { id: page.id });
    assert.equal((await r.request(`${r.origin}/book/clinic/visit`)).status, 404);

    // Someone with bookings ahead stays. Once those are settled they can go, and their record stays readable.
    const held = await refused("people.remove", { person: "tomas", idempotency_key: randomUUID() }, "person_has_bookings");
    assert.equal(held.bookings.length, 5);
    for (const { id } of held.bookings) {
      const { occurrence } = await ok("bookings.read", { id });
      await write("bookings.cancel", { id, occurrenceId: occurrence.id, reason: "Tomas is leaving" });
    }
    for (const time of ["first", "repeated"]) assert.equal((await write("people.remove", { person: tomas.id })).removed, true, time);
    assert.equal((await r.request(`${r.origin}/book/tomas`)).status, 404);
    assert.equal((await ok("bookings.list")).totalCount, 6, "with one person left nobody has to be named again");
    assert.equal((await ok("bookings.list", { person: "tomas" })).totalCount, 7);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

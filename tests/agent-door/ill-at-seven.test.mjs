import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const zone = "Europe/London", hour = 3_600_000;
/** On the hour, `hours` from now, and a date in the clinic's zone. */
const at = hours => new Date(new Date().setUTCMinutes(0, 0, 0) + hours * hour).toISOString();
const dateOf = instant => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(instant));
const person = (handle, name) => ({ handle, name, timezone: zone, title: "Physiotherapist", biography: "Sports injuries.", focusAreas: [], socialProof: [] });
/** Everyday work goes at once; what changes a public page or reaches people waits for the owner. */
const asking = (...held) => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, ...held.map(id => ({ id, class: id, do: "approval", approver: ["sponsor"], wait: "P30D" }))] });
const closures = (...days) => ({ blockUsHolidays: false, reopenedHolidays: [], timeOff: days.map(day => ({ startDate: day, endDate: day })) });

contract(["AVAIL-001", "AVAIL-011", "AGENT-001", "TEAM-001", "NOTIFY-003"], "somebody is ill: an agent closes their day at once, nobody can book it, a visit without a new time is not reminded, and only a change that opens time waits for the owner", async () => {
  const mail = [], told = name => mail.filter(([to]) => to === `${name.toLowerCase()}@example.invalid`).map(([, subject]) => subject);
  const r = await reportRuntime({ interceptMail: async request => {
    const message = await request.json();
    mail.push([message.personalizations[0].to[0].email.toLowerCase(), message.subject.split(":")[0]]);
  } });
  r.release();
  const call = (tool, args = {}, scope = "dial:write") => r.privateTool(`dial.${tool}`, { ...args, ...(scope === "dial:read" ? {} : { idempotency_key: randomUUID() }) }, scope);
  const ok = async (...given) => { const answer = await call(...given); assert.ok(!errorCode(answer) && answer.result.structuredContent, `${given[0]} ${JSON.stringify(answer.result ?? answer)}`); return answer.result.structuredContent; };
  /** The owner's page for a held request: what it says, in the order it says it. */
  const held = async (...given) => {
    const approval = (await call(...given)).result._meta["com.runeditrun/approval"];
    assert.ok(approval, `${given[0]} waits for the owner`);
    return (await (await r.api(`/agents/api/approvals/${approval.id}`)).json()).approval.summary.items;
  };
  try {
    await ok("profile.save", person("tess", "Tess Marlow"));
    await ok("people.add", person("owen", "Owen Lane"));
    const event = { ...eventInput("visit"), title: "Standard visit", minimumNoticeMinutes: 0 };
    const tess = (await ok("event.create", { ...event, person: "tess" })).id;
    const owen = (await ok("event.create", { ...event, slug: "visit-owen", person: "owen" })).id;
    await ok("delivery.check");
    for (const id of [tess, owen]) await ok("event.publish", { id });
    const start = at(30), ill = dateOf(start), later = dateOf(at(30 + 48));
    const booking = { startAt: start, inviteeTimezone: zone, name: "Ada", email: "ada@example.invalid", answers: {}, notify: false };
    const ada = await ok("bookings.create", { ...booking, eventTypeId: owen }, "dial:book");
    const free = async (page, day) => (await (await r.request(`${r.origin}/api/public/book/${page}/availability?week=${day}`)).json()).slots.filter(slot => dateOf(slot.startAt) === day).length;
    assert.ok(await free("owen/visit-owen", ill));

    // Bea was told that Owen is ill and has no new time yet. Her reminders rest, and Cal's still go.
    const book = async (name, hours) => ({ name, ...await ok("bookings.create", { ...booking, startAt: at(hours), name, email: `${name}@example.invalid`, eventTypeId: owen, notify: true }, "dial:book") });
    const bea = await book("Bea", 54), cal = await book("Cal", 55), read = () => ok("bookings.read", { id: bea.id }, "dial:read");
    const rest = (occurrenceId, wanted) => ok("bookings.rest_reminders", { id: bea.id, occurrenceId, rest: wanted });
    const page = async (occurrenceId, wanted) => (await r.api(`/api/app/bookings/${bea.id}/reminders`, { method: "POST", body: JSON.stringify({ occurrenceId, rest: wanted }) })).json();
    const until = async (name, subject) => {
      for (let wait = 0; wait < 80 && !told(name).includes(subject); wait++) { await r.scheduled(); await new Promise(resolve => setTimeout(resolve, 250)); }
      assert.ok(told(name).includes(subject), `${name} hears ${subject}`);
    };
    const hourBefore = visit => r.db.prepare("UPDATE delivery_outbox SET next_attempt_at=? WHERE occurrence_id=? AND idempotency_key LIKE '%:reminder:60:%'").bind(at(-1), visit.occurrence.id).run();
    const resting = await rest(bea.occurrence.id, true);
    assert.deepEqual([resting.remindersScheduled, (await read()).remindersRestSince], [false, resting.remindersRestSince]);
    for (const visit of [bea, cal]) await hourBefore(visit);
    await until("Cal", "Reminder");
    const off = await read();
    assert.deepEqual([told("Bea"), off.state, off.deliveries.filter(row => row.state === "failed")], [["Confirmed"], "confirmed", []], "the visit stands, nothing reminds her and no mail reads as failed");

    // Woken, only a reminder whose time is still to come goes. The owner's page does the same.
    assert.equal((await rest(bea.occurrence.id, false)).remindersScheduled, true);
    assert.deepEqual((await read()).deliveries.filter(row => row.kind === "reminder").map(row => [row.recipientRole, row.state]).sort(), [["invitee", "pending"], ["operator", "pending"]]);
    assert.ok((await page(bea.occurrence.id, true)).remindersRestSince);

    // A new time ends the rest by itself, and a page still open on the old time cannot put the new one to rest.
    const moved = await ok("bookings.reschedule", { id: bea.id, occurrenceId: bea.occurrence.id, startAt: at(100), inviteeTimezone: zone }, "dial:reschedule");
    assert.deepEqual([moved.notices.remindersScheduled, (await read()).remindersRestSince, (await page(bea.occurrence.id, true)).remindersRestSince], [true, undefined, undefined]);
    await hourBefore(moved);
    await until("Bea", "Reminder");
    assert.deepEqual(told("Bea"), ["Confirmed", "Rescheduled", "Reminder"]);
    await rest(moved.occurrence.id, true);
    await ok("bookings.cancel", { id: bea.id, occurrenceId: moved.occurrence.id }, "dial:cancel");
    await until("Bea", "Booking cancelled");
    assert.equal((await read()).remindersRestSince, undefined);

    // Live and external wait here. Closing the day does not: it only takes free times away.
    await r.adopt(asking("live", "external"));
    const closed = await ok("availability.save_closures", { person: "owen", ...closures(ill) });
    assert.deepEqual([await free("owen/visit-owen", ill), await free("tess/visit", ill) > 0], [0, true]);
    assert.deepEqual(closed.visitsInClosedTime, [{ id: ada.id, eventTitle: "Standard visit", startAt: start }], "the visit stands, and the agent is told");
    assert.deepEqual(closed.windows, [], "nobody said when Owen works, so closing a day writes no weekly hours");
    assert.match(closed.next, /still stand.*No weekly hours are saved/su);
    assert.equal((await ok("bookings.read", { id: ada.id }, "dial:read")).state, "confirmed");

    // Closing more goes at once. Opening a day waits, alone or beside a new closed one, and nothing changes meanwhile.
    await ok("availability.save_closures", { person: "owen", ...closures(ill, later) });
    await held("availability.save_closures", { person: "owen", ...closures(ill) });
    const words = await held("availability.save_closures", { person: "owen", ...closures(later, dateOf(at(30 + 96))) });
    assert.ok(words.some(line => line.startsWith("No longer listed as closed: ")) && words.every(line => !/[{[]/.test(line)), words.join("\n"));
    assert.equal(await free("owen/visit-owen", ill), 0);

    // The same holds for weekly hours and one date. A shorter day whose starts fall elsewhere opens those starts.
    const windows = startMinute => [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute, endMinute: 1020 }));
    await ok("event.replace_availability", { id: tess, windows: windows(540) });
    await held("event.replace_availability", { id: tess, windows: windows(545) });
    await held("event.replace_availability", { id: tess, windows: windows(480) });
    await ok("event.save_date_override", { id: tess, override: { hostDate: ill, mode: "closed", windows: [] } });
    await held("event.save_date_override", { id: tess, override: { hostDate: ill, mode: "open", windows: [{ startMinute: 600, endMinute: 660 }] } });
    assert.equal(await free("tess/visit", ill), 0);

    // The company's own policy still decides: one that holds everyday work holds this too.
    await r.adopt(asking("standard", "live", "external"));
    await held("availability.save_closures", { person: "tess", ...closures(later) });
    assert.ok(await free("tess/visit", later));
  } finally { await r.close(); }
});

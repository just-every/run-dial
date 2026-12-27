import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const zone = "Europe/London", joss = "joss@example.invalid", address = name => `${name.toLowerCase()}@example.invalid`;
/** On the hour, `hours` from now. */
const at = hours => new Date(new Date().setUTCMinutes(0, 0, 0) + hours * 3_600_000).toISOString();
const approving = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules,
  ...["live", "external"].map(id => ({ id, class: id, do: "approval", approver: ["sponsor"], wait: "P30D" }))] });

contract(["TEAM-001", "AGENT-001", "NOTIFY-001"], "an agent runs a second person's diary: they are told, their visits go to the other in one step with one true message, and a client always finds who is free", async () => {
  const mail = [], r = await reportRuntime({ async interceptMail(request) {
    const { personalizations, subject, content } = await request.json();
    mail.push({ to: personalizations[0].to[0].email, subject, text: content.map(part => part.value).join(" ") });
  } });
  r.release();
  const scopes = { "bookings.create": "dial:book", "bookings.reschedule": "dial:reschedule", "bookings.cancel": "dial:cancel" };
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, scopes[tool] ?? (/[._](save|set$|add|remove|create|publish|update|disable|check)/.test(tool) ? "dial:write" : "dial:read"));
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const refused = async (tool, args, code) => { const answer = await call(tool, { ...args, idempotency_key: randomUUID() }); assert.equal(errorCode(answer), code, `${tool} ${JSON.stringify(answer.result)}`); return answer.result._meta["com.runeditrun/error"]; };
  /** The owner's part: read the request and approve it. */
  const approve = async pending => {
    const path = `/agents/api/approvals/${pending.result._meta["com.runeditrun/approval"].id}`, { approval } = await (await r.api(path)).json();
    assert.equal((await r.api(`${path}/approve`, { method: "POST", body: JSON.stringify({ revision: approval.revision, summary_sha256: approval.summary_sha256 }) })).status, 200);
    return approval.summary.items;
  };
  const open = async () => (await (await r.request(`${r.origin}/api/public/home/people`)).json()).people.map(({ handle }) => handle);
  const letters = to => mail.filter(message => message.to === to).map(({ subject }) => subject.split(":")[0]);
  const settle = async expected => {
    const done = () => Object.entries(expected).every(([to, subjects]) => letters(to).length >= subjects.length);
    for (let tries = 0; tries < 60 && !done(); tries++) { await r.scheduled(); await delay(250); }
    for (const [to, subjects] of Object.entries(expected)) assert.deepEqual(letters(to).sort(), [...subjects].sort(), to);
  };
  const person = (handle, name) => ({ handle, name, timezone: zone, title: "Physiotherapist", biography: "Sports injuries.", focusAreas: [], socialProof: [] });
  try {
    // Approved while one person was here, asked again once there are two: the answer is the finished one.
    await r.adopt(approving());
    const first = { ...person("ines", "Ines Varga"), why: "The clinic opens on Monday.", idempotency_key: randomUUID() };
    assert.ok((await approve(await call("profile.save", first))).includes("Reason given: The clinic opens on Monday."), "the owner sees why");
    const saved = await ok("profile.save", first);
    await r.adopt(openPolicy());
    const second = await write("people.add", person("joss", "Joss Amin"));
    assert.deepEqual([second.noticeEmail, await ok("profile.save", first)], [null, saved]);
    await refused("profile.save", person("ines", "Ines Varga"), "person_required");

    // An address in use is refused with a free one, and nothing was made.
    const event = { ...eventInput("visit"), title: "Clinic visit", minimumNoticeMinutes: 1440 };
    const ines = (await write("event.create", { ...event, person: "ines" })).id;
    const { freeSlug } = await refused("event.create", { ...event, person: "joss" }, "slug_taken");
    assert.deepEqual([freeSlug, await ok("event.list", { person: "joss" })], ["visit-joss", []]);
    const other = (await write("event.create", { ...event, slug: freeSlug, person: "joss" })).id;
    await refused("event.update_details", { id: other, details: Object.fromEntries(Object.entries({ ...event, slug: "visit" }).filter(([key]) => !["availability", "alternativeRequestsEnabled"].includes(key))) }, "slug_taken");
    await write("delivery.check", {});
    for (const id of [ines, other]) await write("event.publish", { id });
    // Two people and no shared page yet: the front page carries the name the business gave for its receipts.
    const title = async () => /<title>([^<]*)/.exec(await (await r.request(`${r.origin}/`)).text())?.[1];
    assert.equal(await title(), "Dial");
    await write("payments.settings_set", { taxEnabled: false, businessName: "Varga Physiotherapy" });
    assert.equal(await title(), "Varga Physiotherapy");
    const shared = await write("shared_pages.save", { handle: "clinic", slug: "visit", name: "Clinic", title: "Clinic visit", description: "Whoever is free first.", eventTypeIds: [ines, other] });

    // Without an address the tool says that nobody told them. With one they hear once.
    const booking = (name, startAt, eventTypeId = other) => ({ eventTypeId, startAt, inviteeTimezone: zone, name, email: address(name), answers: {} });
    const [untold] = (await write("bookings.create", booking("Ada", at(50)))).notices.people;
    assert.deepEqual([untold.name, untold.noticeEmail, untold.queued], ["Joss Amin", null, false]);
    assert.match(untold.next, /no address for Joss Amin/);
    await refused("profile.save", { ...person("ines", "Ines Varga"), person: "ines", noticeEmail: "ines@example.invalid" }, "added_people_only");
    await write("profile.save", { ...person("joss", "Joss Amin"), person: "joss", noticeEmail: joss });
    assert.equal((await write("bookings.create", booking("Bea", at(51)))).notices.people[0].queued, true);
    await write("bookings.create", booking("Cy", at(52)));
    assert.equal((await write("bookings.create", booking("Una", at(52), ines))).notices.people, undefined, "the first person hears as an operator");

    // Inside the notice only on purpose, and never over a clash.
    assert.deepEqual((await refused("bookings.create", booking("Eli", at(3)), "slot_invalid")).reasons, ["minimum_notice"]);
    await write("bookings.create", { ...booking("Eli", at(3)), belowNotice: true });
    assert.deepEqual((await refused("bookings.create", { ...booking("Flo", at(3)), belowNotice: true }, "slot_invalid")).reasons, ["dial_booking"]);

    // A walk-in is written down afterwards, tells nobody, and never over a visit that stands.
    const passed = await refused("bookings.create", { ...booking("Wim", at(-2)), belowNotice: true }, "slot_invalid");
    assert.match(passed.next, /alreadyTookPlace true/);
    await refused("bookings.create", { ...booking("Wim", at(54)), alreadyTookPlace: true }, "not_started");
    const walkIn = await write("bookings.create", { ...booking("Wim", at(-2)), alreadyTookPlace: true });
    assert.deepEqual([walkIn.notices.queued, walkIn.notices.remindersScheduled, walkIn.attendance], [false, false, null]);
    assert.deepEqual((await refused("bookings.create", { ...booking("Xan", at(-2)), alreadyTookPlace: true }, "slot_invalid")).reasons, ["dial_booking"]);
    const wim = await ok("bookings.read", { id: walkIn.id });
    assert.match(wim.history[0].reason, /^Written down after it had started/);

    // Two of Joss's visits go to Ines: one keeps its time, one moves because Ines is busy then.
    const find = async (name, who) => (await ok("bookings.list", { person: who, query: name })).bookings[0];
    const bea = await find("Bea", "joss"), cy = await find("Cy", "joss");
    const give = ({ id, occurrence }, startAt) => ({ id, occurrenceId: occurrence.id, startAt, inviteeTimezone: zone, toEventTypeId: ines, reason: "Joss is ill." });
    await refused("bookings.reschedule", { ...give(bea, at(51)), toEventTypeId: other }, "same_person");
    assert.deepEqual((await refused("bookings.reschedule", give(cy, at(52)), "slot_invalid")).reasons, ["dial_booking"]);
    assert.equal((await find("Cy", "joss")).occurrence.startAt, at(52), "a refused move changes nothing");
    await write("bookings.reschedule", give(bea, at(51)));
    await write("bookings.reschedule", give(cy, at(53)));
    assert.deepEqual([await find("Bea", "joss"), (await find("Bea", "ines")).id], [undefined, bea.id]);
    const moved = await ok("bookings.read", { id: bea.id });
    assert.deepEqual([moved.occurrence.startAt, moved.history.length, moved.person], [at(51), 2, undefined]);
    assert.match(moved.history[1].reason, /^From Joss Amin to Ines Varga\. Joss is ill\.$/);
    await write("bookings.create", booking("Gus", at(51)));
    const [ada] = [await find("Ada", "joss")];
    await write("bookings.cancel", { id: ada.id, occurrenceId: ada.occurrence.id, reason: "Clinic closed" });
    await settle({ [address("Wim")]: [], [address("Bea")]:["Confirmed", "Now with Ines Varga"], [address("Cy")]: ["Confirmed", "Now with Ines Varga"], [address("Ada")]: ["Confirmed", "Booking cancelled"],
      [joss]: ["New booking", "New booking", "New booking", "New booking", "Now with Ines Varga", "Now with Ines Varga", "Booking cancelled"] });
    const words = name => mail.findLast(message => message.to === address(name)).text;
    // What Gus writes from his booking's page reaches Joss, whom he will see, and the first person.
    const told = () => mail.filter(({ subject, text }) => subject.startsWith("Message about") && /ten minutes late\.\n\nYour reply to this email goes to the client\.$/.test(text)).map(({ to }) => to);
    const wrote = async (name, letters) => {
      const { status } = await r.request(`${r.origin}/api/public${/\/manage\/[\w-]+/.exec(mail.find(message => message.to === address(name)).text)[0]}/contact-host`, { method: "POST",
        headers: { Origin: r.origin, "Content-Type": "application/json" }, body: JSON.stringify({ idempotencyKey: randomUUID(), message: "I am running ten minutes late." }) });
      assert.equal(status, 200);
      for (let tries = 0; tries < 60 && told().length < letters; tries++) { await r.scheduled(); await delay(250); }
    };
    await wrote("Gus", 2);
    assert.deepEqual([told().length, told().includes(joss)], [2, true]);
    assert.match(words("Bea"), /now with Ines Varga instead of Joss Amin\. The time has not changed\./);
    assert.match(words("Cy"), /now with Ines Varga instead of Joss Amin\. The time has changed too\./);

    // Joss leaves. The shared page goes on with Ines, and a closed page leads to Ines too.
    assert.deepEqual(await open(), ["ines", "joss"]);
    await write("event.disable", { id: other });
    for (const [name, startAt] of [["Gus", at(54)], ["Eli", at(55)]]) await write("bookings.reschedule", give(await find(name, "joss"), startAt));
    await write("people.remove", { person: second.id });
    // A client of an old visit is still heard, but not by the one who left.
    await wrote("Ada", 3);
    assert.deepEqual([told().length, told().filter(to => to === joss).length], [3, 1]);
    // Somebody whose own booking link is out of date is told to ask, not to book again.
    for (const dead of ["/manage/", "/book/ines/visit/confirmed?token="]) assert.match(await (await r.request(`${r.origin}${dead}${"x".repeat(43)}`)).text(), /do not book again/);
    const front = async () => (await (await r.request(`${r.origin}/`)).text()).match(/href="\/book[^"]*"/g) ?? [];
    assert.deepEqual(await front(), ['href="/book/clinic/visit"', 'href="/book/ines"'], "the front page leads to what can be booked, and to nobody who left");
    const left = async handle => (await (await r.request(`${r.origin}/api/public/home/people?closed=${handle}`)).json()).left;
    assert.deepEqual([await left("joss"), await left("ines"), await left("nobody")], ["Joss Amin", null, null]);
    const times = await (await r.request(`${r.origin}/api/public/book/clinic/visit/availability?week=${at(80).slice(0, 10)}`)).json();
    assert.ok(times.slots.length, "one person left still takes bookings on the shared page");
    await write("shared_pages.remove", { id: shared.id });
    assert.equal((await r.request(`${r.origin}/book/clinic/visit`)).status, 404);
    assert.deepEqual(await open(), ["ines"]);
    assert.doesNotMatch(await (await r.request(`${r.origin}/`)).text(), /waiting for its owner/);
    await write("event.disable", { id: ines });
    assert.deepEqual([await open(), await front()], [[], []], "nobody is named who cannot be booked");
    // The handle can go to somebody new, who is not mailed at the address of the one who left.
    const back = await write("people.add", { ...person("joss", "Joss Baker") });
    assert.deepEqual([back.id, back.name, back.noticeEmail], [second.id, "Joss Baker", null]);
  } finally { await r.close(); }
});

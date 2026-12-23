import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { eventInput } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const day = 86400000;
const approving = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules,
  ...["live", "external"].map(id => ({ id, class: id, do: "approval", approver: ["sponsor"], wait: "P30D" }))] });

contract(["TEAM-001", "AGENT-001"], "a request about an added person approved 29 days later runs once for that person, or is refused", async () => {
  const mail = [], r = await reportRuntime({ movableClock: true, async interceptMail(request) { mail.push(await request.json()); } });
  r.release();
  try {
    const started = Date.now(), at = (offset, hour = 10) => `${new Date(started + offset * day).toISOString().slice(0, 10)}T${hour}:00:00.000Z`;
    const scopes = { "bookings.create": "dial:book", "bookings.reschedule": "dial:reschedule", "bookings.cancel": "dial:cancel" };
    const call = (tool, args) => r.privateTool(`dial.${tool}`, args, scopes[tool] ?? (/\.(save|add|remove|create|publish|check)/.test(tool) ? "dial:write" : "dial:read"));
    const ok = async (tool, args = {}) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
    const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
    const person = (handle, name) => ({ handle, name, timezone: "Europe/London", title: "Physiotherapist", biography: "Sports injuries and recovery.", focusAreas: [], socialProof: [] });
    await write("profile.save", person("rosa", "Rosa Lind"));
    await write("people.add", person("tomas", "Tomas Okoro"));
    await write("people.add", person("una", "Una Berg"));
    await write("delivery.check", {});
    const visit = {};
    for (const who of ["rosa", "tomas", "una"]) {
      const { id } = await write("event.create", { ...eventInput(`visit-${who}`), title: `Visit with ${who}`, bookingHorizonDays: 365, person: who,
        availability: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute: 360, endMinute: 1200 })) });
      await write("event.publish", { id });
      visit[who] = id;
    }
    const create = (name, startAt, who = "tomas") => ({ eventTypeId: visit[who], startAt, inviteeTimezone: "Europe/London", name, email: `${name.toLowerCase()}@example.invalid`, answers: {} });
    for (const [name, offset] of [["Move", 40], ["Cancel", 41], ["Gone", 12]]) await write("bookings.create", create(name, at(offset)));
    const { bookings: list } = await ok("bookings.list", { person: "tomas" });
    const find = name => list.find(item => item.inviteeName === name);

    await r.adopt(approving());
    const hold = async (tool, args) => {
      const sent = { ...args, idempotency_key: randomUUID() }, pending = await call(tool, sent);
      const approval = pending.result._meta?.["com.runeditrun/approval"];
      assert.ok(approval, `${tool} ${JSON.stringify(pending.result)}`);
      const path = "/agents/api/approvals/" + approval.id;
      return { async answer() {
        const view = (await (await r.api(path)).json()).approval;
        const body = await (await r.api(`${path}/approve`, { method: "POST", body: JSON.stringify({ revision: view.revision, summary_sha256: view.summary_sha256 }) })).json();
        const result = (await call(tool, sent)).result;
        assert.deepEqual((await call(tool, sent)).result.structuredContent, result.structuredContent, "asking again runs nothing again");
        return { state: body.approval?.code ?? body.approval?.state ?? body.code, result };
      } };
    };
    const ref = name => ({ id: find(name).id, occurrenceId: find(name).occurrence.id });
    const held = {
      free: await hold("bookings.create", create("Free", at(45))),
      taken: await hold("bookings.create", create("Late", at(46))),
      move: await hold("bookings.reschedule", { ...ref("Move"), startAt: at(50), inviteeTimezone: "Europe/London" }),
      cancel: await hold("bookings.cancel", { ...ref("Cancel"), reason: "Clinic closed" }),
      gone: await hold("bookings.cancel", { ...ref("Gone"), reason: "Clinic closed" }),
      removeBusy: await hold("people.remove", { person: "una" }),
    };
    await r.adopt(openPolicy());
    await write("bookings.create", create("Walkin", at(46)));
    await write("bookings.create", create("Newcomer", at(47), "una"));
    await r.moveClock(29 * day);
    await r.adopt(approving());
    const before = mail.length, outcome = {};
    for (const [name, request] of Object.entries(held)) outcome[name] = await request.answer();
    assert.deepEqual(Object.fromEntries(Object.entries(outcome).map(([name, { state }]) => [name, state])),
      { free: "executed", taken: "slot_invalid", move: "executed", cancel: "executed", gone: "not_available", removeBusy: "person_has_bookings" });
    assert.deepEqual(outcome.removeBusy.result._meta["com.runeditrun/error"].bookings.map(item => item.startAt), [at(47)]);

    const letters = () => mail.slice(before).filter(({ personalizations }) => /^(free|late|move|cancel|gone)@/.test(personalizations[0].to[0].email));
    for (let tries = 0; tries < 20 && letters().length < 3; tries++) { await r.scheduled(); await delay(250); }
    assert.deepEqual(letters().map(({ personalizations, subject }) => `${personalizations[0].to[0].email.split("@")[0]} ${subject.split(":")[0]}`).sort(),
      ["cancel Booking cancelled", "free Confirmed", "move Rescheduled"]);
    for (const { content } of letters()) {
      const text = content.map(part => part.value).join(" ");
      assert.ok(text.includes("Tomas Okoro") && !text.includes("Rosa Lind") && !text.includes("Una Berg"), text);
    }
    await r.adopt(openPolicy());
    const after = Object.fromEntries((await ok("bookings.list", { person: "tomas" })).bookings.map(item => [item.inviteeName, [item.state, item.occurrence.startAt]]));
    assert.deepEqual(after, { Free: ["confirmed", at(45)], Walkin: ["confirmed", at(46)], Move: ["rescheduled", at(50)], Cancel: ["cancelled", at(41)], Gone: ["confirmed", at(12)] });
  } finally { await r.close(); }
});

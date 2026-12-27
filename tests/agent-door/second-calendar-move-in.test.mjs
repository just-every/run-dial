import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved, zone } from "./csv-calendar.mjs";

/** A Dial, and the steps an agent takes to move files in and out again. */
async function dial() {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : /availability/.test(tool) ? "dial:availability" : /\.(add|save|publish|check|price_set)$/.test(tool) ? "dial:write" : "dial:read");
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const until = async (tool, state, job) => { let step; for (let n = 0; n < 20 && step?.state !== state; n++) step = await write(tool, { jobId: job.jobId, fingerprint: job.fingerprint }); assert.equal(step.state, state); return step; };
  const moveIn = async (files, person) => { const job = await write("move_in.prepare", { files, ...(person ? { person } : {}) }); await until("move_in.apply", "completed", job); return job; };
  return { r, call, ok, write, until, moveIn };
}

contract(["TEAM-001", "DATA-003", "AGENT-001"], "each person's saved schedule moves into their own calendar, catches up on its own and comes back out alone", async () => {
  const { r, call, ok, write, until, moveIn } = await dial();
  const people = async person => (await ok("bookings.list", { person })).bookings.filter(item => item.state !== "cancelled").map(item => item.inviteeName).sort();
  try {
    const both = day(0), ada = { id: "a1", on: both, who: "Ada" }, bea = { id: "a2", on: day(1), who: "Bea" }, cy = { id: "b1", on: both, who: "Cy" }, dee = { id: "b2", on: day(2), who: "Dee" };
    const first = await moveIn(saved("ines", "Ines", [ada, bea]));
    await write("people.add", { handle: "tomas", name: "Tomas Okoro", title: "Massage", biography: "Deep tissue.", timezone: zone, focusAreas: [], socialProof: [] });
    const [, tomas] = (await ok("people.list", {})).people;

    const hisFiles = saved("tomas", "Tomas", [cy, dee]);
    const preview = await ok("move_in.preview", { files: hisFiles, person: "tomas" });
    assert.equal(preview.person.name, "Tomas Okoro");
    assert.deepEqual([preview.mode, preview.bookings.arriving, preview.notHeld.length], ["first", 2, 0], "Ada's visit at the same time is on the other calendar");
    // While one person's plan waits for its yes, the next one's files are told so and not taken for a wrong capture.
    const his = await write("move_in.prepare", { files: hisFiles, person: "tomas" }), next = await call("move_in.preview", { files: saved("umar", "Umar", [cy]), person: "tomas" });
    assert.equal(errorCode(next), "move_in_refused"); assert.match(JSON.stringify(next), /Another saved move has not finished.*one old account at a time/);
    await until("move_in.apply", "completed", his);
    assert.deepEqual(await people("ines"), ["Ada", "Bea"]);
    assert.deepEqual(await people("tomas"), ["Cy", "Dee"]);
    assert.equal(errorCode(await call("move_in.preview", { files: hisFiles, person: "ines" })), "move_in_refused", "the same files never fill a second calendar");

    const state = await ok("move_in.status", {}), massage = state.eventTypes.find(type => type.title === "Massage with Tomas");
    assert.match(massage.dialLink, /\/book\/tomas\/massage-tomas$/);
    await write("delivery.check", {}); await write("event.publish", { id: massage.id });
    const free = async on => (await ok("availability.slots", { eventTypeId: massage.id, week: on })).slots.filter(slot => slot.startAt.startsWith(on)).map(slot => new Date(slot.startAt).getUTCHours());
    assert.ok(!(await free(both)).includes(10), "his moved-in visit is not sold again");
    assert.ok((await free(bea.on)).includes(10), "her visit does not close his time");

    // Each account is caught up on its own. The other person's visits are neither missing nor forgotten.
    const older = await moveIn(saved("tomas", "Tomas", [cy, { ...dee, status: "cancelled" }]), "tomas");
    const hers = await moveIn(saved("ines", "Ines", [ada, { ...bea, status: "cancelled" }]), "ines");
    const { openDifferences } = await ok("move_in.status", {});
    assert.deepEqual(openDifferences.map(item => [item.name, item.kind]).sort(), [["Bea", "cancelled"], ["Dee", "cancelled"]]);

    const another = await call("move_in.preview", { files: saved("someone", "Someone", [cy]), person: "tomas" });
    assert.equal(errorCode(another), "move_in_refused"); assert.match(JSON.stringify(another), /different source account/);
    const swapped = await call("move_in.preview", { files: saved("tomas", "Tomas", [cy]), person: "ines" });
    assert.equal(errorCode(swapped), "move_in_refused", "a catch-up stays with the person the account moved in for"); assert.match(JSON.stringify(swapped), /moved in for Tomas Okoro/);

    await moveIn(saved("tomas", "Tomas", [cy]), "tomas");
    for (const { jobId, fingerprint } of [his, older]) {
      const early = await call("move_in.undo", { jobId, fingerprint, idempotency_key: randomUUID() });
      assert.equal(errorCode(early), "move_in_refused"); assert.match(JSON.stringify(early), /Undo every later catch-up of this old account first/);
    }
    assert.deepEqual(await people("tomas"), ["Cy", "Dee"], "no move is taken out from under a later one");
    await until("move_in.undo", "undone", hers);
    assert.deepEqual(await people("tomas"), ["Cy", "Dee"]);
    // A price somebody set on her draft since is their work, and stands beside the event type.
    const { id } = state.eventTypes.find(type => type.title === "Massage with Ines"), kept = async () => (await until("move_in.undo", "undone", first)).kept.map(item => item.entity);
    await write("payments.price_set", { id, price: { amountCents: 8000, durationPrices: [] } });
    assert.ok((await kept()).some(({ table, recordId }) => table === "event_types" && recordId === id), "a priced event type stays, and is listed");
    assert.equal((await ok("payments.price_get", { id })).amountCents, 8000);
    assert.deepEqual(await people("ines"), []);
    assert.ok(tomas.id);
  } finally { await r.close(); }
});

contract(["DATA-003", "AGENT-001"], "a full book of two hundred coming visits moves in to its last step and comes back out in steps after one yes", async () => {
  const { r, call, ok, write, moveIn } = await dial();
  try {
    const job = await moveIn(saved("ines", "Ines", Array.from({ length: 200 }, (_, n) => ({ id: `f${n}`, on: day(n), who: `client${n}` }))));
    const [move] = (await ok("move_in.status", {})).jobs, held = async () => (await r.db.prepare("SELECT count(*) AS n FROM bookings").first()).n;
    assert.deepEqual([move.state, await held()], ["completed", 200]);
    const allowed = autonomousPolicy(), undo = { jobId: job.jobId, fingerprint: job.fingerprint };
    await r.adopt({ ...allowed, rules: [...allowed.rules, { id: "destructive", class: "destructive", do: "approval", approver: ["sponsor"], wait: "P30D" }] });
    const asked = await call("move_in.undo", { ...undo, idempotency_key: randomUUID() });
    assert.equal(await held(), 200, "nothing goes before the owner's yes");
    assert.equal((await r.decide(asked)).body.approval.state, "executed");
    const left = await held();
    assert.ok(left < 200, "the first step already takes visits out");
    assert.equal((await write("move_in.undo", undo)).state, "undoing");
    assert.ok(await held() < left, "the next step asks nobody again");
  } finally { await r.close(); }
});

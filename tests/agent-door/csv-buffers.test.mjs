import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved } from "./csv-calendar.mjs";

contract(["DATA-003", "AVAIL-001"], "a booking moved in from the CSV templates keeps the time around it free, and what the old service says was paid", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : /availability/.test(tool) ? "dial:availability" : /\.(publish|check)$/.test(tool) ? "dial:write" : "dial:read");
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const until = async (tool, state, { jobId, fingerprint }) => { let step; for (let n = 0; n < 20 && step?.state !== state; n++) step = await write(tool, { jobId, fingerprint }); assert.equal(step.state, state); return step; };
  const moveIn = async files => { const job = await write("move_in.prepare", { files }); await until("move_in.apply", "completed", job); return job; };
  const paid = async () => Object.fromEntries((await r.db.prepare("SELECT b.invitee_name AS who,a.value_json AS value FROM booking_answers a JOIN bookings b ON b.id=a.booking_id WHERE a.question_key='imported_payment' ORDER BY who").all()).results.map(row => [row.who, JSON.parse(row.value)]));
  const said = (sum, id) => `${sum} through the old booking service, reference ${id}`;
  try {
    const ada = { id: "a1", on: day(0), who: "Ada", paid: "40.00 GBP" }, ben = { id: "a2", on: day(1), who: "Ben" }, cy = { id: "a3", on: day(2), who: "Cy", paid: "30.00 GBP" };
    const files = saved("ines", "Ines", [ada, ben, cy]).map(file => file.name === "bookings.csv"
      ? { ...file, text: file.text.replace("answers,", "answers,buffer_before,buffer_after,").replace(/confirmed,,/g, "confirmed,,,30,") } : file);
    const first = await moveIn(files);
    assert.ok(!/buffer_after|"paid"/.test(JSON.stringify(first.notImported ?? [])));
    const before = await paid();
    assert.deepEqual(before, { Ada: said("40.00 GBP", "a1"), Cy: said("30.00 GBP", "a3") });

    // Later exports: Ben has paid, Ada's sum is another one, and Cy is no longer shown as paid.
    const unpaid = { ...cy, paid: "" }, changes = report => report.differences.filter(item => item.payment).map(item => [item.name, item.kind, item.payment.dial]).sort();
    const later = await moveIn(saved("ines", "Ines", [{ ...ada, paid: "15.00 GBP" }, { ...ben, paid: "25.00 GBP" }, unpaid]));
    assert.deepEqual(changes(later), [["Ada", "payment_changed", before.Ada], ["Ben", "payment_changed", null], ["Cy", "payment_changed", before.Cy]]);
    const seen = await paid();
    assert.deepEqual([seen.Ada, seen.Ben], [said("15.00 GBP", "a1"), said("25.00 GBP", "a2")]);
    assert.match(seen.Cy, /refund.*30\.00 GBP/u);
    assert.deepEqual((await ok("move_in.status")).openDifferences, []);
    // The same payments once more say nothing new. A move and a payment seen together are both told.
    const moved = { ...ben, paid: "26.00 GBP", on: day(4) }, again = await moveIn(saved("ines", "Ines", [{ ...ada, paid: "15.00 GBP" }, moved, unpaid]));
    assert.deepEqual(changes(again), [["Ben", "moved", seen.Ben]]);
    assert.equal((await paid()).Ben, said("26.00 GBP", "a2"));

    const early = await call("move_in.undo", { jobId: later.jobId, fingerprint: later.fingerprint, idempotency_key: randomUUID() });
    assert.equal(errorCode(early), "move_in_refused", "each export was read against the one before it");
    await until("move_in.undo", "undone", again); assert.deepEqual(await paid(), seen);
    await until("move_in.undo", "undone", later); assert.deepEqual(await paid(), before);

    const [massage] = (await ok("move_in.status")).eventTypes;
    await write("delivery.check", {}); await write("event.publish", { id: massage.id });
    const minutes = (await ok("availability.slots", { eventTypeId: massage.id, week: day(0) })).slots.map(slot => slot.startAt).filter(at => at.startsWith(day(0))).map(at => at.slice(11, 16));
    assert.ok(minutes.includes("09:00"), "nothing is asked for before it");
    assert.ok(!minutes.includes("11:00") && !minutes.includes("11:15"), "the half hour after it is not sold");
    assert.ok(minutes.includes("11:30"));
    const out = await until("move_in.undo", "undone", first);
    assert.ok(!out.kept.some(item => item.entity.table === "bookings"), "no visit counts as changed");
  } finally { await r.close(); }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved } from "./csv-calendar.mjs";

contract(["DATA-003", "AVAIL-001"], "a booking moved in from the CSV templates keeps the time around it free", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const ok = async (tool, args = {}) => { const answer = await r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : /availability/.test(tool) ? "dial:availability" : /\.(publish|check)$/.test(tool) ? "dial:write" : "dial:read"); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  try {
    const files = saved("ines", "Ines", [{ id: "a1", on: day(0), who: "Ada" }]).map(file => file.name === "bookings.csv"
      ? { ...file, text: file.text.replace("answers\n", "answers,buffer_before,buffer_after,paid\n").replace(/confirmed,\n/, "confirmed,,,30,40.00 GBP\n") } : file);
    const { jobId, fingerprint, notImported } = await write("move_in.prepare", { files });
    assert.ok(!/buffer_after|"paid"/.test(JSON.stringify(notImported ?? [])));
    let step; for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId, fingerprint });
    const kept = await r.db.prepare("SELECT value_json FROM booking_answers WHERE question_key='imported_payment'").all();
    assert.deepEqual(kept.results.map(row => JSON.parse(row.value_json)), ["40.00 GBP through the old booking service, reference a1"]);
    const [massage] = (await ok("move_in.status")).eventTypes;
    await write("delivery.check", {}); await write("event.publish", { id: massage.id });
    const minutes = (await ok("availability.slots", { eventTypeId: massage.id, week: day(0) })).slots.map(slot => slot.startAt).filter(at => at.startsWith(day(0))).map(at => at.slice(11, 16));
    assert.ok(minutes.includes("09:00"), "nothing is asked for before it");
    assert.ok(!minutes.includes("11:00") && !minutes.includes("11:15"), "the half hour after it is not sold");
    assert.ok(minutes.includes("11:30"));
  } finally { await r.close(); }
});

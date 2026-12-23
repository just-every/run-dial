import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved } from "./csv-calendar.mjs";

contract(["DATA-003", "AGENT-001"], "a later capture in the CSV templates catches up like any other", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const ok = async (tool, args = {}) => { const answer = await r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : "dial:read"); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const moveIn = async files => {
    const { jobId, fingerprint } = await write("move_in.prepare", { files });
    let step; for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId, fingerprint });
    assert.equal(step.state, "completed");
  };
  try {
    const ada = { id: "a1", on: day(0), who: "Ada" }, bea = { id: "a2", on: day(1), who: "Bea" }, cy = { id: "a3", on: day(2), who: "Cy" };
    await moveIn(saved("ines", "Ines", [ada, bea]));
    await moveIn(saved("ines", "Ines", [ada, { ...bea, status: "cancelled" }, cy]));
    const { openDifferences } = await ok("move_in.status");
    assert.deepEqual(openDifferences.map(item => [item.name, item.kind]), [["Bea", "cancelled"]]);
    await write("move_in.settle", { bookingId: openDifferences[0].bookingId, action: "release" });
    assert.deepEqual((await ok("bookings.list")).bookings.filter(item => item.state !== "cancelled").map(item => item.inviteeName).sort(), ["Ada", "Cy"]);
  } finally { await r.close(); }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved } from "./csv-calendar.mjs";
import { countingBuild } from "./wrapped-build.mjs";

const asking = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules.filter(rule => rule.class !== "destructive"),
  { id: "destructive", class: "destructive", do: "approval", approver: ["sponsor"], wait: "P30D" }] });

contract(["DATA-003", "AGENT-001"], "a move of 60 bookings comes back out completely after one yes, and nobody is written to", async () => {
  const mail = [], r = await reportRuntime({ build: countingBuild, async interceptMail(request) { mail.push(await request.text()); } });
  r.release();
  const call = (tool, args) => r.privateTool(`dial.${tool}`, { ...args, idempotency_key: randomUUID() }, "dial:move-in");
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), JSON.stringify(answer.result ?? answer)); return answer.result.structuredContent; };
  const held = async () => (await (await r.readDatabase()).prepare("SELECT count(*) AS count FROM bookings").first()).count;
  try {
    const { jobId, fingerprint } = await ok("move_in.prepare", { files: saved("ines", "Ines", Array.from({ length: 60 }, (_, n) => ({ id: `visit-${n}`, on: day(n), who: `Guest${n}` }))) });
    let step; for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await ok("move_in.apply", { jobId, fingerprint });
    assert.deepEqual([step.state, await held()], ["completed", 60]);

    await r.adopt(asking());
    const approval = (await call("move_in.undo", { jobId, fingerprint })).result._meta["com.runeditrun/approval"], path = "/agents/api/approvals/" + approval.id;
    assert.equal(await held(), 60, "nothing goes before the yes");
    const { revision, summary_sha256 } = (await (await r.api(path)).json()).approval;
    assert.equal((await (await r.api(`${path}/approve`, { method: "POST", body: JSON.stringify({ revision, summary_sha256 }) })).json()).approval.state, "executed");
    // The yes named every record of this move, so the steps that finish it do not ask again.
    const steps = [];
    for (let n = 0; n < 30 && step.state !== "undone"; n++) {
      const left = await held();
      step = await ok("move_in.undo", { jobId, fingerprint });
      if (step.state === "undoing") steps.push({ left, queries: await (await r.request(r.origin + "/__queries")).json() });
    }
    assert.deepEqual([step.state, step.kept, await held()], ["undone", [], 0]);
    // Every record still in costs queries. 500 bookings, the most one move brings, have to fit in one of D1's requests.
    const [most, least] = [steps[0], steps.at(-1)], each = (most.queries - least.queries) / (most.left - least.left);
    assert.ok(most.queries + each * (500 - most.left) < 1000, `one step of 500 bookings: ${JSON.stringify([most, least])}`);
    await r.scheduled();
    assert.deepEqual([mail, r.calls], [[], []]);
  } finally { await r.close(); }
});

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

    // Dot gave no address and comes along without one. Eve stands beside Ada, and each capture says so again until it can bring them.
    const dot = { id: "a4", on: day(3), who: "Dot", email: "" }, eve = { id: "a5", on: ada.on, who: "Eve" }, names = async () => (await ok("bookings.list")).bookings.filter(item => item.state !== "cancelled").map(item => item.inviteeName).sort();
    const waiting = async () => (await ok("move_in.status")).notHeld.map(item => item.startAt.slice(0, 10)).sort();
    await moveIn(saved("ines", "Ines", [ada, cy, dot, eve]));
    assert.deepEqual([await names(), await waiting()], [["Ada", "Cy", "Dot"], [eve.on]]);
    const dotted = (await ok("bookings.list", { query: "Dot" })).bookings[0];
    assert.equal(dotted.inviteeEmail, null);
    const answered = { ...dot, email: "dot@example.invalid" }, gone = { ...ada, status: "cancelled" };
    await moveIn(saved("ines", "Ines", [gone, cy, answered, eve]));
    assert.deepEqual([await names(), await waiting()], [["Ada", "Cy", "Dot"], [eve.on]]);
    const open = (await ok("move_in.status")).openDifferences, of = name => open.find(item => item.name === name);
    assert.deepEqual([open.length, of("Ada").kind, of("Dot").kind], [2, "cancelled", "invitee_changed"]);
    await write("move_in.settle", { bookingId: of("Ada").bookingId, action: "release" });
    assert.ok(!errorCode(await r.privateTool("dial.clients.set_email", { client: dotted.client, email: answered.email, idempotency_key: randomUUID() }, "dial:write")));
    await moveIn(saved("ines", "Ines", [gone, cy, answered, eve]));
    assert.deepEqual([await names(), await waiting(), (await ok("move_in.status")).openDifferences], [["Cy", "Dot", "Eve"], [], []]);

    // Erasing Eve reaches every capture that named them.
    const kept = async () => { const { results } = await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").all(), rows = [];
      for (const { name } of results) if (JSON.stringify((await r.db.prepare(`SELECT * FROM "${name}"`).all()).results).includes("eve@example.invalid")) rows.push(name);
      return rows; };
    assert.ok((await kept()).length > 1);
    const { id } = (await ok("bookings.list")).bookings.find(item => item.inviteeName === "Eve");
    assert.equal((await r.api(`/api/app/bookings/${id}`, { method: "DELETE" })).status, 202);
    assert.deepEqual(await kept(), []);
  } finally { await r.close(); }
});

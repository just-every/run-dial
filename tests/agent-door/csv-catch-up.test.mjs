import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { brotliDecompressSync, inflateRawSync } from "node:zlib";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { day, saved } from "./csv-calendar.mjs";

contract(["DATA-003", "AGENT-001"], "a later capture in the CSV templates catches up like any other", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const ok = async (tool, args = {}) => { const answer = await r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : "dial:read"); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const moveIn = async files => {
    const { jobId, fingerprint, arrivingChanged } = await write("move_in.prepare", { files });
    let step; for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId, fingerprint });
    assert.equal(step.state, "completed");
    return arrivingChanged.map(item => item.client);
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
    const waiting = async () => (await ok("move_in.status")).notHeld.map(item => `${item.client} ${item.startAt.slice(0, 10)}`).sort();
    assert.deepEqual(await moveIn(saved("ines", "Ines", [ada, cy, dot, eve])), ["Dot"]);
    assert.deepEqual([await names(), await waiting()], [["Ada", "Cy", "Dot"], [`Eve ${eve.on}`]]);
    const dotted = (await ok("bookings.list", { query: "Dot" })).bookings[0];
    assert.equal(dotted.inviteeEmail, null);
    const answered = { ...dot, email: "dot@example.invalid" }, gone = { ...ada, status: "cancelled" };
    await moveIn(saved("ines", "Ines", [gone, cy, answered, eve]));
    assert.deepEqual([await names(), await waiting()], [["Ada", "Cy", "Dot"], [`Eve ${eve.on}`]]);
    const open = (await ok("move_in.status")).openDifferences, of = name => open.find(item => item.name === name);
    assert.deepEqual([open.length, of("Ada").kind, of("Dot").kind], [2, "cancelled", "invitee_changed"]);
    await write("move_in.settle", { bookingId: of("Ada").bookingId, action: "release" });
    assert.ok(!errorCode(await r.privateTool("dial.clients.set_email", { client: dotted.client, email: answered.email, idempotency_key: randomUUID() }, "dial:write")));
    await moveIn(saved("ines", "Ines", [gone, cy, answered, eve]));
    assert.deepEqual([await names(), await waiting(), (await ok("move_in.status")).openDifferences], [["Cy", "Dot", "Eve"], [], []]);

    // Erasing Eve reaches every capture that named them. Saved plans are compressed, so they are read open.
    const plan = text => { try { const { data, compression } = JSON.parse(text); return String((compression === "brotli" ? brotliDecompressSync : inflateRawSync)(Buffer.from(data, "base64"))); } catch { return ""; } };
    const kept = async (who = "Eve") => { const { results } = await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").all(), rows = [];
      for (const { name } of results) {
        const all = (await r.db.prepare(`SELECT * FROM "${name}"`).all()).results, jobs = Object.values(Object.groupBy(all, row => row.job_id ?? ""));
        if ([JSON.stringify(all), ...all.map(row => plan(row.plan_json)), ...jobs.map(parts => plan(parts.map(row => row.body).join("")))].some(text => text.includes(`"${who}"`) || text.includes(`${who.toLowerCase()}@example.invalid`) || who === "Cy" && text.includes("12.34 GBP"))) rows.push(name);
      }
      return rows; };
    assert.ok((await kept()).length > 1);
    const { id } = (await ok("bookings.list")).bookings.find(item => item.inviteeName === "Eve");
    assert.equal((await r.api(`/api/app/bookings/${id}`, { method: "DELETE" })).status, 202);
    assert.deepEqual(await kept(), []);

    // Fay and Gil only ever stood in copies, beside Cy, the first of them without Fay's address. Fay asks to be erased.
    // No later capture brings Fay or Eve back, held or not.
    const fay = { id: "a6", on: cy.on, who: "Fay" }, gil = { id: "a7", on: cy.on, who: "Gil" };
    await moveIn(saved("ines", "Ines", [gone, cy, answered, { ...fay, email: "" }, gil]));
    await moveIn(saved("ines", "Ines", [gone, cy, answered, gil, fay]));
    assert.ok((await kept("Fay")).length);
    const post = async (path, body) => { const response = await r.api(path, { method: "POST", body: JSON.stringify(body) }), text = await response.text(); assert.equal(response.status, 200, text); return JSON.parse(text); };
    const erase = async email => { const { confirmation, expiresAt } = await post("/api/app/privacy/preview", { email }); assert.equal((await post("/api/app/privacy/erase", { email, confirmation, expiresAt })).localComplete, true); };
    await erase("fay@example.invalid");
    assert.deepEqual(await kept("Fay"), []);
    await moveIn(saved("ines", "Ines", [cy, answered, gil, fay, { ...eve, on: cy.on }]));
    assert.deepEqual([await kept("Fay"), await kept("Eve"), await waiting(), await names()], [[], [], [`Gil ${gil.on}`], ["Cy", "Dot"]]);

    // Cy pays at the old service. What a catch-up wrote about that goes with Cy too.
    // It brings no booking in, and still writes on one, so under Ask first it waits for a yes that names it.
    const { jobId, fingerprint } = await write("move_in.prepare", { files: saved("ines", "Ines", [{ ...cy, paid: "12.34 GBP" }, answered]) }), usual = openPolicy();
    await r.adopt({ ...usual, rules: [...usual.rules, { id: "live", class: "live", do: "approval", approver: ["sponsor"], wait: "P30D" }] });
    const asked = await r.privateTool("dial.move_in.apply", { jobId, fingerprint, idempotency_key: randomUUID() }, "dial:move-in"), { approval } = await (await r.api(`/agents/api/approvals/${asked.result._meta["com.runeditrun/approval"].id}`)).json();
    assert.ok(approval.summary.items.includes("Write what the old scheduler now says was paid on 1 bookings already here"), approval.summary.items.join(" / "));
    assert.ok(!(await kept("Cy")).includes("booking_answers"), "nothing is written before the yes");
    assert.equal((await r.decide(asked)).body.approval.state, "executed");
    await r.adopt(usual);
    assert.ok((await kept("Cy")).includes("booking_answers"));
    await erase("cy@example.invalid");
    assert.deepEqual(await kept("Cy"), []);
  } finally { await r.close(); }
});

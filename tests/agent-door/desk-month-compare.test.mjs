import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { deskFiles, mail, visits } from "../move-in/desk-month.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract(["DATA-003", "AGENT-001"], "a business whose desk makes the bookings is told what its desk could still have done, and what its files do not say", async () => {
  const r = await reportRuntime();
  r.release();
  try {
    const november = { fromDate: "2026-11-01", throughDate: "2026-11-30" };
    const stop = await r.privateTool("dial.clients.stop", { email: "stopped@example.invalid", idempotency_key: randomUUID() }, "dial:stop");
    assert.ok(!errorCode(stop), JSON.stringify(stop.result));
    // The client of "came" said stop to the company's letters. That never closes the diary to them.
    const letters = await r.privateTool("dial.stops.take", { stops: [{ email: "came@example.invalid", at: "2026-01-05", said_to: "Platter, the stop link in a letter" }], idempotency_key: randomUUID() }, "stops:write");
    assert.ok(!errorCode(letters), JSON.stringify(letters.result));
    const reply = await r.privateTool("dial.move_in.compare", { ...november, files: deskFiles() }, "dial:move-in");
    assert.ok(!errorCode(reply), JSON.stringify(reply.result));
    const form = new FormData();
    for (const file of deskFiles()) form.append("files", new File([file.text], file.name));
    form.set("options", JSON.stringify({ choices: {}, asOf: new Date().toISOString(), ...november }));
    const response = await r.request(r.origin + "/api/app/move-in/compare", { method: "POST", body: form, headers: { Cookie: r.cookie, Origin: r.origin } });
    assert.equal(response.status, 200, await response.clone().text());
    const { all } = await response.json();
    const answer = reply.result.structuredContent, measure = label => answer.measures.find(item => item.label === label);
    assert.equal(answer.cases, visits.length);
    assert.equal(measure("Mail to clients").new, mail);
    assert.deepEqual(measure("Times two visits met"), { label: "Times two visits met", old: "1", new: "0", better: null });
    assert.match(answer.not_compared.join(" "), /Not looked at: prices, deposits, packages, receipts, text messages/);
    assert.match(measure("No-shows recorded").old, /^1 among the 2 of \d+ visits whose record says$/);
    const refusedAndStood = all.filter(item => /^Refused/.test(item.new) && !/^Booked, then/.test(item.old)).length;
    assert.match(answer.headline, new RegExp(`\\(${refusedAndStood} visits that stood in the old record\\)`));
    for (const visit of visits) {
      const shown = all.find(item => item.at === `${visit.start}:00.000Z`);
      assert.match(shown.new, visit.dial, visit.id);
      assert.equal(shown.better, visit.better, visit.id);
      if (visit.old) assert.match(shown.old, visit.old, visit.id);
      if (visit.note)assert.match(shown.note ?? "", visit.note, visit.id);
    }
  } finally { await r.close(); }
});

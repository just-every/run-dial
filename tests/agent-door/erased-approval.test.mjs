import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { keptSummary } from "../../modules/agent-door/held-payload.ts";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { at, capacityFixture, monday, plus, write } from "./capacity-fixture.mjs";

contract("OPER-002", "a decided approval withholds text about a person whom only their address named", () => {
  const items = ["Add a private client note", "Private words about ann"], email = "ann@example.invalid";
  assert.deepEqual(keptSummary({ target: { email }, items }), { withheld: ["target.email", "items"] });
  assert.deepEqual(keptSummary({ target: { id: "f".repeat(64), email }, items }), { target: { id: "f".repeat(64) }, items, withheld: ["target.email"] });
});

contract(["OPER-002", "AGENT-001"], "erasing a person also empties decided approvals that no longer carry their address", async () => {
  const r = await capacityFixture();
  const stored = async id => (await r.readDatabase()).prepare("SELECT state,saved FROM agent_door_approvals WHERE id=?").bind(id).first();
  try {
    for (const [index, name] of ["ann", "ben"].entries()) await r.visitor(at(plus(monday, index), "09:00"), { name, email: name + "@example.invalid" });
    const held = heldPolicy();
    await r.adopt({ ...held, rules: held.rules.filter(rule => rule.class === "*") });
    const notes = {};
    for (const [who, action] of [["ann", "approve"], ["ann", "reject"], ["ben", "approve"]]) {
      const pending = await r.call("clients.add_note", write({ email: who + "@example.invalid", body: `Private words about ${who}` }), "dial:write");
      assert.equal(pending.decision?.disposition, "approval", errorCode(pending));
      const id = pending.result._meta["com.runeditrun/approval"].id;
      assert.equal((await r.decide(pending, action)).ok, true);
      (notes[who] ??= []).push(id);
      // Once decided, the record keeps the note but not whose it is.
      const { saved } = await stored(id);
      assert.ok(saved.includes("Private words") && !saved.includes(who + "@example.invalid"));
    }
    const erase = { email: "ann@example.invalid" }, proof = await r.owner("privacy/preview", erase);
    await r.owner("privacy/erase", { ...erase, confirmation: proof.confirmation, expiresAt: proof.expiresAt });
    for (const id of notes.ann) {
      const { saved } = await stored(id);
      assert.ok(!saved.includes("Private words"));
      assert.ok(JSON.parse(saved).tombstone);
    }
    assert.ok((await stored(notes.ben[0])).saved.includes("Private words about ben"));
  } finally { await r.close(); }
});

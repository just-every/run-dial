import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { write } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract("PAY-001", "an agent hears that customers cannot pay a priced event before Stripe is connected", async () => {
  const r = await reportRuntime();
  const ok = async (name, args, scope = "write") => {
    const answer = await r.privateTool("dial." + name, args, "dial:" + scope);
    assert.ok(answer.result?.structuredContent, name + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  try {
    await ok("profile.save", write(profile));
    const event = await ok("event.create", write(eventInput("lesson")));
    await ok("event.replace_availability", write({ id: event.id, windows: eventInput().availability }));
    assert.deepEqual((await ok("event.readiness", { id: event.id }, "read")).cardPayments, { needed: false });
    await ok("payments.price_set", write({ id: event.id, price: { amountCents: 6000, durationPrices: [] } }));
    const waiting = (await ok("event.readiness", { id: event.id }, "read")).cardPayments;
    assert.equal(waiting.ready, false);
    assert.match(waiting.next, /connect Stripe/);
    assert.equal((await ok("event.publish", write({ id: event.id }))).cardPayments.ready, false);
  } finally { await r.close(); }
});

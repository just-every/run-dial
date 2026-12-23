import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { write } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract(["PAY-001", "EVENT-007"], "an agent cannot put a price on a group event whose seats nobody could pay", async () => {
  const r = await reportRuntime();
  const call = (name, args, scope = "write") => r.privateTool("dial." + name, args, "dial:" + scope);
  try {
    assert.ok((await call("profile.save", write(profile))).result?.structuredContent);
    const circle = (await call("event.create", write({ ...eventInput("circle"), groupCapacity: 6 }))).result.structuredContent;
    const refused = await call("payments.price_set", write({ id: circle.id, price: { amountCents: 1500, durationPrices: [] } }));
    assert.equal(errorCode(refused), "group_payment_unsupported");
    assert.equal((await call("payments.price_get", { id: circle.id }, "read")).result.structuredContent.amountCents, null);
  } finally { await r.close(); }
});

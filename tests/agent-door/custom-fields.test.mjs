import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const write = args => ({ ...args, idempotency_key: randomUUID() });
const content = response => {
  assert.ok(response.result?.structuredContent, errorCode(response) ?? String(response.status));
  return response.result.structuredContent;
};

contract(["CUSTOM-001", "CUSTOM-002", "AGENT-001"], "signed and native private fields share later values across restart and respect company decisions", async () => {
  const r = await reportRuntime();
  const native = async (path, body, status = 200, method = body ? "POST" : "GET") => {
    const response = await r.api(path, { method, body: JSON.stringify(body) });
    assert.equal(response.status, status, path);
    return response.json();
  };
  const fields = "/api/app/custom-fields";
  const call = (action, args, scope = "dial:read") => r.tool("dial.custom_fields." + action, args, scope);
  const mutate = (action, args) => call(action, write(args), "dial:write");
  try {
    await native("/api/app/profile", profile, 200, "PATCH");
    const event = await native("/api/app/event-types", eventInput("planning"), 201);
    await native("/api/app/event-types/" + event.id + "/publish", {});
    const startAt = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10) + "T12:00:00.000Z";
    const { id } = content(await r.tool("dial.bookings.create", write({ eventTypeId: event.id, startAt,
      inviteeTimezone: "UTC", name: "Synthetic guest", email: "guest@example.invalid", answers: {} }), "dial:book"));
    const target = { entity: "booking", id };
    const path = fields + "/booking/" + id;
    const definition = { entity: "booking", kind: "text", label: "Private planning note" };
    const first = await native(fields, { ...definition, kind: "checkbox" }, 201);
    await native(path + "/" + first.id, { value: false }, 200, "PUT");
    for (let i = 2; i <= 20; i++) await native(fields, { ...definition, label: "Internal " + i }, 201);
    assert.equal(errorCode(await call("create", write(definition))), "insufficient_scope");
    const later = content(await mutate("create", { ...definition, label: "Private follow-up" }));
    const entry = { ...target, fieldId: later.id };
    const set = value => mutate("set", { ...entry, value });
    const saved = "Synthetic private follow-up";
    assert.equal(content(await set(saved)).saved, true);
    const check = (rows, value) => {
      assert.equal(rows.length, 21);
      assert.equal(rows.find(row => row.id === first.id).value, false);
      assert.equal(rows.find(row => row.id === later.id).value, value);
    };
    check(await native(path), saved);
    assert.equal(errorCode(await set(true)), "invalid_field_value");
    assert.equal(errorCode(await mutate("set", { ...entry, id: event.id, value: "wrong target" })), "not_found");
    assert.equal((await r.request(r.origin + path)).status, 401);
    check(content(await call("read", target)), saved);

    await r.adopt({ ...autonomousPolicy(), rules: [{ id: "review", class: "*", do: "review" }], reviewers: ["sponsor"] });
    const updated = saved + " revised";
    const reviewed = await set(updated);
    assert.equal(reviewed.decision.disposition, "review");
    assert.equal(content(reviewed).saved, true);
    const protectedPolicy = { ...autonomousPolicy(), rules: [
      { id: "ordinary", class: "standard", do: "autonomous" },
      { id: "private", class: "sensitive", do: "blocked" },
      { id: "protect", class: "destructive", do: "blocked" },
    ] };
    await r.adopt(protectedPolicy);
    assert.equal(errorCode(await call("read", target)), "policy_blocked");
    assert.equal(errorCode(await set(null)), "policy_blocked");
    assert.equal(errorCode(await mutate("remove", { fieldId: later.id })), "policy_blocked");
    await r.adopt(heldPolicy());
    const pending = await set(null);
    assert.equal(pending.decision.disposition, "approval");
    check(await native(path), updated);
    await r.adopt(protectedPolicy);
    assert.equal((await r.decide(pending)).body.approval.state, "refused");
    await r.adopt(autonomousPolicy());
    await r.restart();
    check(content(await call("read", target)), updated);
    check((await native("/api/app/bookings/" + id)).customFields, updated);
    assert.equal(content(await call("list", { entity: "booking" })).find(row => row.id === later.id).label, later.label);
    const { manageUrl } = await native("/api/app/bookings/" + id + "/manage-link/rotate", {});
    for (const route of ["/events/" + profile.handle + "/planning", new URL(manageUrl).pathname]) {
      const response = await r.request(r.origin + "/api/public" + route);
      assert.equal(response.status, 200);
      const body = await response.text();
      for (const text of [first.label, later.label, saved]) assert.ok(!body.includes(text));
    }
    await r.stop();
    assert.equal((await mutate("create", definition)).status, 401);
    assert.equal((await call("read", target)).status, 401);
    check(await native(path), updated);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

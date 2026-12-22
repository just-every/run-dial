import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const eventScope = "events:read dial:read";
const pollUri = id => "dial://polls/" + id;
const policy = (...rules) => {
  const document = autonomousPolicy();
  return { ...document, rules: [...document.rules, ...rules] };
};
const blocked = { id: "private", class: "sensitive", do: "blocked" };

contract(["BASE-AGENT-010", "AGENT-001", "POLL-001"], "retained polls follow current host and sensitive read authority in either change order", async () => {
  const r = await reportRuntime();
  const owner = async (path, body, status = 200, method = "POST") => {
    const response = await r.api("/api/app/" + path, { method, body: JSON.stringify(body) });
    assert.equal(response.status, status, path);
    return response.json();
  };
  const ok = async (name, args, scope) => {
    const answer = await r.tool(name, args, scope);
    assert.ok(answer.result?.structuredContent, name + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  const write = (name, args) => ok(name, { ...args, idempotency_key: randomUUID() }, "dial:write");
  const list = (args = {}, scope = eventScope) => ok("dial.events.list", args, scope);
  const native = async scope => (await list({}, scope)).events.filter(row => row.uri.startsWith("dial://"));
  const detail = id => ok("dial.polls.read", { id });
  try {
    const discovery = (await r.mcp("server/discover")).result.capabilities;
    assert.equal(discovery.resources, undefined);
    assert.equal(discovery.tools.listChanged, false);
    assert.deepEqual((await r.mcp("resources/templates/list")).result.resourceTemplates, []);
    assert.equal(errorCode(await r.mcp("subscriptions/listen", { notifications: { toolsListChanged: true } })), "capability_not_declared");

    const host = await owner("profile", profile, 200, "PATCH");
    const event = await owner("event-types", eventInput(), 201);
    await owner(`event-types/${event.id}/publish`, {});
    const day = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
    const start = hour => day + "T" + hour + ":00:00.000Z";
    const participants = [1, 2].map(n => ({ name: "Participant " + n, email: `poll${n}@example.invalid` }));
    const create = async people => (await owner("polls", {
      eventTypeId: event.id, title: "Synthetic planning", participants: people, starts: [start(12), start(14)],
      closesAt: new Date(Date.now() + 86400000).toISOString(),
    }, 201)).id;
    const first = await create(participants), second = await create(participants.slice(0, 1));
    const email = "client@example.invalid";
    await ok("dial.bookings.create", { eventTypeId: event.id, startAt: start(16), inviteeTimezone: "UTC",
      name: "Synthetic client", email, answers: {}, idempotency_key: randomUUID() }, "dial:book");
    await write("dial.clients.add_note", { email, body: "Private client note" });
    await write("dial.polls.set_tally", { id: first, show: true });
    await write("dial.polls.close", { id: first });
    await write("dial.polls.close", { id: second });
    await write("dial.polls.set_tally", { id: second, show: true });

    assert.equal((await detail(first)).participants.length, 2);
    assert.equal((await detail(second)).participants.length, 1);
    const history = await native();
    const [client, ...polls] = history;
    assert.equal(client.type, "dial.client.note_added");
    assert.deepEqual(polls.map(row => [row.uri, row.type]), [
      [pollUri(first), "dial.poll.tally_changed"], [pollUri(first), "dial.poll.closed"],
      [pollUri(second), "dial.poll.closed"], [pollUri(second), "dial.poll.tally_changed"],
    ]);
    assert.doesNotMatch(JSON.stringify(history), /@example.invalid|Private client note|Synthetic planning/);
    assert.equal(errorCode(await r.mcp("resources/read", { uri: pollUri(first) })), "capability_not_declared");
    assert.deepEqual(await native("events:read"), []);
    assert.equal(errorCode(await r.tool("dial.events.list", {}, "dial:read")), "insufficient_scope");

    // Only the second operator is seeded directly. The owner transfers and restores the event type.
    const operatorId = randomUUID();
    await r.db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES (?, 'other@example.invalid', 'Other host', 'member', 'active', ?)`).bind(operatorId, Date.now()).run();
    const other = await owner("api-hosts", { operatorId }, 201);
    const transfer = id => owner(`api-hosts/${id}/events`, { eventTypeId: event.id, transferBookings: true });
    await transfer(other.id);
    for (const id of [first, second]) assert.equal(errorCode(await r.tool("dial.polls.read", { id })), "not_found");
    assert.deepEqual(await ok("dial.polls.list", {}), []);
    assert.equal(errorCode(await r.tool("dial.clients.history", { email })), "client_not_found");
    assert.deepEqual(await native(), []);
    const hidden = await list({ after: client.id, limit: 1 });
    assert.deepEqual(hidden.events, []);
    assert.ok(hidden.cursor && hidden.cursor !== client.id && !polls.some(row => row.id === hidden.cursor));
    assert.deepEqual(await list({ after: hidden.cursor, limit: 1 }), hidden);
    await transfer(host.id);
    assert.equal((await detail(first)).participants.length, 2);
    assert.deepEqual(await native(), history);
    let after = client.id;
    for (const row of polls) {
      const page = await list({ after, limit: 1 });
      assert.deepEqual(page, { events: [row], cursor: row.id });
      after = page.cursor;
    }

    await r.adopt(policy(blocked));
    assert.equal(errorCode(await r.tool("dial.polls.read", { id: first })), "policy_blocked");
    assert.deepEqual(await native(), []);
    assert.equal((await list({ after: client.id, limit: 1 })).events[0].type, "policy.adopted");
    await r.adopt(policy(blocked, { id: "one", class: "sensitive", do: "autonomous", max: 1 }));
    assert.equal(errorCode(await r.tool("dial.polls.read", { id: first })), "policy_blocked");
    assert.equal((await detail(second)).participants.length, 1);
    assert.deepEqual(await native(), polls.slice(2));
    assert.deepEqual((await list({ after: client.id, limit: 1 })).events, [polls[2]]);

    await r.adopt({ ...policy({ id: "review", class: "sensitive", do: "review" }), reviewers: ["sponsor"] });
    assert.deepEqual(await native(), []);
    await r.adopt(policy({ id: "held", class: "sensitive", do: "approval", approver: ["sponsor"], wait: "PT1H" }));
    const pending = await r.tool("dial.polls.read", { id: first });
    assert.equal(pending.decision.disposition, "approval");
    const decided = await r.decide(pending);
    assert.equal(decided.body.approval.state, "executed");
    // The person deciding sees what is held. The agent's events name only the class.
    assert.deepEqual(decided.heldDecision.classes[0].facts, { measure: 2, kind: "meeting poll participants and votes" });
    assert.deepEqual(await native(), []);
    const approvals = (await list({}, "events:read")).events.filter(row => row.decision_id === pending.decision.id);
    assert.deepEqual(approvals.map(row => row.type), ["approval.pending", "approval.decided"]);
    for (const row of approvals) {
      assert.deepEqual(row.classes, [{ class: "sensitive" }]);
    }
    assert.equal(approvals[1].state, "executed");
    await transfer(other.id);
    assert.deepEqual((await list()).events.filter(row => row.decision_id === pending.decision.id), approvals);
    await transfer(host.id);

    const metered = { id: "metered", class: "sensitive", seed: "dial", max_per_day: 100, do: "autonomous" };
    for (const rule of [metered, { ...metered, class: "*" }]) {
      await r.adopt(policy(rule));
      assert.equal((await detail(first)).participants.length, 2);
      assert.deepEqual(await native(), []);
    }
    await r.adopt(policy({ ...metered, agent: "another-agent" }));
    assert.deepEqual((await native()).filter(row => row.type.startsWith("dial.poll.")), polls);
    await r.adopt({ ...autonomousPolicy(), rules: [{ id: "standard", class: "standard", do: "autonomous" }] });
    assert.equal(errorCode(await r.tool("dial.polls.read", { id: first })), "policy_unset");
    assert.deepEqual(await native(), []);
    await r.adopt(autonomousPolicy());
    assert.deepEqual(await native(), history);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, day, offerFixture, privateField, result, write } from "./offer-fixture.mjs";

const blocked = { ...autonomousPolicy(), rules: [{ id: "block", class: "*", do: "blocked" }] };
const review = { ...autonomousPolicy(), rules: [{ id: "review", class: "*", do: "review" }], reviewers: ["sponsor"] };

contract(["AGENT-001", "BASE-AGENT-007", "LINK-002"], "signed approval checks private revisions and current state on resume", async () => {
  const r = await offerFixture();
  const decide = async (answer, expected) => {
    assert.equal(answer.decision?.disposition, "approval");
    assert.equal((await r.decide(answer)).body.approval.state, expected);
  };
  try {
    await r.adopt(heldPolicy());
    const args = r.input();
    const pending = await r.call("offer", args);
    assert.equal(await r.count("booking_links"), 0);
    await r.privacy();
    await decide(pending, "executed");
    const receipt = await r.ok("offer", args);
    const { id } = receipt;
    const read = await r.call("handoff", { id });
    await decide(read, "executed");
    const resumed = await r.call("handoff", { id }, undefined, { requestState: read.result.requestState });
    const link = r.privateLink(resumed);
    await r.privacy(link);
    assert.equal(await r.count("booking_links"), 1);
    const revoke = await r.call("revoke", write({ id }));
    await r.owner("booking-links/" + id + "/revoke", {});
    await decide(revoke, "refused");
    assert.ok(errorCode(await r.call("handoff", { id }, undefined, { requestState: read.result.requestState })));
    const stale = await r.call("offer", r.input());
    const native = await r.owner("booking-links", { eventTypeId: r.event.id, kind: "single_use", offeredStarts: [at(12)],
      holdHours: 12, expiresAt: new Date(Date.now() + 86400000).toISOString() }, 201);
    await decide(stale, "refused");
    await r.owner("booking-links/" + native.id + "/revoke", {});
    const changed = await r.call("offer", r.input());
    await r.owner("profile", { ...r.host, title: "New host title" }, 200, "PATCH");
    await decide(changed, "refused");
    assert.equal(await r.count("booking_links"), 2);
    assert.equal(await r.count("delivery_outbox"), 0);
    await r.privacy(link);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BASE-AGENT-007", "LINK-002"], "an approved private read rechecks a competing native hold on resume", async () => {
  const r = await offerFixture();
  try {
    const { id } = await r.ok("offer", { ...r.input(), holdHours: 0 });
    const original = await r.handoff(id);
    await r.adopt(heldPolicy());
    const pending = await r.call("handoff", { id });
    assert.equal(pending.decision.disposition, "approval");
    const decision = await r.decide(pending);
    assert.equal(decision.body.approval.state, "executed");
    for (const body of [pending.body, decision.body]) {
      assert.ok(!JSON.stringify(body).includes(privateField));
      assert.ok(!JSON.stringify(body).includes(original));
    }
    // The first conflict is buffer-only. The second takes the exact start.
    await r.owner("booking-links", { eventTypeId: r.event.id, kind: "single_use", offeredStarts: [day + "T12:30:00.000Z", at(14)],
      holdHours: 12, expiresAt: new Date(Date.now() + 86400000).toISOString() }, 201);
    const resumed = await r.call("handoff", { id }, undefined, { requestState: pending.result.requestState });
    assert.ok(r.privateLink(resumed) === original);
    assert.deepEqual(result(resumed).bookableStarts, [at(16)]);
    await r.select(original, at(12), 409);
    await r.select(original, at(16));
    assert.equal(await r.count("booking_links"), 2);
    assert.equal(await r.count("delivery_outbox"), 0);
    await r.privacy(original);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BASE-AGENT-005", "BASE-AGENT-011"], "review, blocked rules, pause, revocation and Stop apply to fresh calls and replay", async () => {
  const r = await offerFixture();
  try {
    const args = r.input();
    const operator = await r.db.prepare("SELECT email FROM oa_operators WHERE role='owner'").first("email");
    assert.equal(errorCode(await r.call("offer", write({ ...args, prospect: { name: "Host", email: operator } }))), "self_escalation");
    await r.adopt(heldPolicy());
    const pending = await r.call("offer", r.input());
    await r.adopt(blocked);
    assert.equal((await r.decide(pending)).body.approval.state, "refused");
    assert.equal(errorCode(await r.call("offer", args)), "policy_blocked");
    await r.adopt(review);
    const reviewed = await r.call("offer", args);
    assert.equal(reviewed.decision.disposition, "review");
    const id = reviewed.result.structuredContent.id;
    assert.ok(reviewed.result._meta["com.runeditrun/review"].id);
    assert.equal(await r.count("agent_door_reviews"), 1);
    const link = await r.handoff(id);
    await r.privacy(link);
    const actions = () => Promise.all([r.call("offer", args), r.call("handoff", { id }), r.call("outcome", { id }), r.call("revoke", write({ id }))]);
    await r.adopt(blocked);
    for (const answer of await actions()) assert.equal(errorCode(answer), "policy_blocked");
    await r.adopt(autonomousPolicy(), { paused: true });
    for (const answer of await actions()) assert.equal(errorCode(answer), "agents_paused");
    await r.adopt(heldPolicy());
    const wait = await r.call("offer", r.input([13, 15, 17]));
    await r.revoke();
    const withdrawn = (await r.decide(wait)).body.approval;
    assert.equal(withdrawn.state, "refused");
    assert.equal(withdrawn.code, "approval_authority_lost");
    for (const answer of await actions()) assert.equal(answer.status, 401);
    // Withdrawn consent never returns. New consent works until Stop.
    r.consentAgain();
    await r.adopt(autonomousPolicy());
    await r.ok("events", {});
    await r.stop();
    for (const answer of await actions()) assert.equal(answer.status, 401);
    assert.equal((await r.owner("booking-links"))[0].state, "active");
    await r.owner("booking-links/" + id + "/revoke", {});
    assert.equal(await r.count("booking_links"), 1);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "LINK-002", "AUTH-007"], "a real host transfer closes discovery, public redemption, approval and completed receipts", async () => {
  const r = await offerFixture();
  try {
    const input = r.input(), { id } = await r.ok("offer", input);
    const link = await r.handoff(id);
    const claim = await r.select(link, at(12));
    await r.adopt(heldPolicy());
    const held = await r.call("offer", r.input([13, 15, 17]));
    const operatorId = randomUUID();
    await r.db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES (?, 'other@example.invalid', 'Other Host', 'member', 'active', ?)`).bind(operatorId, Date.now()).run();
    const separate = await r.owner("api-hosts", { operatorId }, 201);
    await r.owner("api-hosts/" + separate.id + "/events", { eventTypeId: r.event.id, transferBookings: true });
    assert.equal((await r.decide(held)).body.approval.state, "refused");
    await r.adopt(autonomousPolicy());
    assert.deepEqual((await r.ok("events", {})).events, []);
    for (const [verb, args] of [["offer", input], ["offer", r.input()], ["handoff", { id }], ["outcome", { id }], ["revoke", write({ id })]])
      assert.equal(errorCode(await r.call(verb, args)), "not_found");
    await r.confirm(claim, 404);
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("booking_links"), 1);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "DATA-002", "LINK-002"], "native person erasure retires open, spent and pending offers without erasing a distinct plus address", async () => {
  const r = await offerFixture();
  try {
    const email = r.prospect.email;
    const first = r.input(), spent = await r.ok("offer", first);
    const redeemed = await r.handoff(spent.id);
    await r.confirm(await r.select(redeemed, at(12)));
    const preview = () => r.owner("privacy/preview", { email });
    const erase = ({ confirmation, expiresAt }, status) => r.owner("privacy/erase", { email, confirmation, expiresAt }, status);
    const stale = await preview();
    assert.equal(stale.offers, 1);
    const draft = r.input([13, 15, 17]), active = await r.ok("offer", draft);
    const link = await r.handoff(active.id);
    const claim = await r.select(link, at(15));
    await erase(stale, 409);
    const control = await r.ok("offer", { ...r.input([18, 19, 20]), prospect: { ...r.prospect, email: "test+control@example.invalid" } });
    await r.adopt(heldPolicy());
    const proposed = r.input([14, 16, 21]);
    const pending = await r.call("offer", proposed);
    assert.equal(pending.decision.disposition, "approval");
    await r.privacy(link, redeemed);
    const next = await preview();
    assert.equal(next.offers, 2);
    assert.equal((await erase(next, 200)).localComplete, true);
    const handle = pending.result._meta["com.runeditrun/approval"].id;
    const page = await (await r.api("/agents/api/approvals/" + handle)).json();
    assert.equal(page.approval.code, "subject_erased");
    assert.equal(page.approval.state, "expired");
    await r.adopt(autonomousPolicy());
    for (const args of [first, draft, proposed]) assert.equal(errorCode(await r.call("offer", args)), "resource_erased");
    await r.confirm(claim, 404);
    for (const id of [active.id, spent.id]) {
      assert.equal(errorCode(await r.call("handoff", { id })), "not_found");
      assert.equal(errorCode(await r.call("outcome", { id })), "not_found");
    }
    assert.equal((await r.ok("outcome", { id: control.id })).state, "active");
    assert.ok(await r.handoff(control.id));
    assert.ok((await r.slots()).includes(at(15)));
    assert.equal(await r.count("booking_link_tokens"), 1);
    assert.equal(await r.count("bookings"), 0);
    await r.privacy(link, redeemed);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "LINK-002", "BOOK-010"], "a new block or host approval rule closes the pending or live path", async () => {
  const r = await offerFixture();
  try {
    await r.adopt(heldPolicy());
    const pending = await r.call("offer", r.input());
    assert.equal(pending.decision.disposition, "approval");
    const block = await r.owner("blocked-addresses", { kind: "email", value: r.prospect.email }, 201);
    assert.equal((await r.decide(pending)).body.approval.state, "refused");
    await r.adopt(autonomousPolicy());
    assert.equal(errorCode(await r.call("offer", r.input())), "blocked");
    assert.equal(await r.count("booking_links"), 0);
    await r.owner("blocked-addresses/" + block.id, undefined, 204, "DELETE");
    const { id } = await r.ok("offer", r.input());
    const link = await r.handoff(id);
    const attempt = await r.select(link, at(12));
    const domain = await r.owner("blocked-addresses", { kind: "domain", value: "example.invalid" }, 201);
    assert.equal(errorCode(await r.call("handoff", { id })), "not_found");
    await r.owner("blocked-addresses/" + domain.id, undefined, 204, "DELETE");
    const change = await r.privateTool("dial.event.save_approval", write({
      id: r.event.id, approval: { required: true, windowHours: 24 },
    }), "dial:write");
    assert.ok(change.result.structuredContent);
    assert.deepEqual((await r.ok("events", {})).events, []);
    assert.equal(errorCode(await r.call("handoff", { id })), "event_unavailable");
    assert.equal(errorCode(await r.call("offer", r.input())), "event_unavailable");
    await r.confirm(attempt, 404);
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("booking_approval_requests"), 0);
    assert.equal(await r.count("delivery_outbox"), 0);
    await r.privacy(link);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BASE-AGENT-007", "LINK-002"], "approval binds every offered start and rechecks the last choice before taking any holds", async () => {
  const r = await offerFixture();
  try {
    await r.adopt(heldPolicy());
    const args = r.input(Array.from({ length: 12 }, (_, i) => 10 + i));
    const pending = await r.call("offer_times", args);
    assert.equal(pending.decision.disposition, "approval");
    const handle = pending.result._meta["com.runeditrun/approval"];
    const { approval } = await (await r.api("/agents/api/approvals/" + handle.id)).json();
    assert.deepEqual(approval.summary.items.filter(item => item.endsWith("Z")), args.offeredStarts);
    await r.privacy();
    assert.equal(await r.count("booking_links"), 0);
    const native = await r.owner("booking-links", { eventTypeId: r.event.id, kind: "single_use", offeredStarts: [at(21)],
      holdHours: 12, expiresAt: new Date(Date.now() + 86400000).toISOString() }, 201);
    assert.equal((await r.decide(pending)).body.approval.state, "refused");
    assert.equal(await r.count("booking_links"), 1);
    await r.owner("booking-links/" + native.id + "/revoke", {});
    const single = r.input([12]);
    const request = await r.call("offer_times", single);
    assert.equal((await r.decide(request)).body.approval.state, "executed");
    const issued = await r.ok("offer_times", single);
    assert.deepEqual(issued.offeredStarts, single.offeredStarts);
    assert.equal(await r.count("delivery_outbox"), 0);
    await r.privacy();
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

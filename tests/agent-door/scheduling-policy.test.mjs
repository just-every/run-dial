import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at as wallTime, capacityFixture, monday, zone } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const write = args => ({ ...args, idempotency_key: randomUUID() });
const at = hour => new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10) + `T${hour}:00:00.000Z`;
const target = booking => ({ id: booking.id, occurrenceId: booking.occurrence.id });
const policy = rules => ({ ...autonomousPolicy(), rules });
async function fixture() {
  const runtime = await reportRuntime();
  const call = (name, args, scope) => runtime.tool("dial." + name, args, "dial:" + scope);
  const ok = async (...args) => {
    const answer = await call(...args);
    assert.ok(answer.result?.structuredContent, args[0] + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  try {
    await ok("profile.save", write(profile), "write");
    const event = await ok("event.create", write(eventInput("planning")), "write");
    await ok("event.replace_availability", write({ id: event.id, windows: eventInput().availability }), "write");
    await ok("event.publish", write({ id: event.id }), "write");
    const input = hour => write({ eventTypeId: event.id, startAt: at(hour), inviteeTimezone: "UTC",
      name: "Synthetic guest", email: "guest@example.invalid", answers: {} });
    return { ...runtime, ok, call, input, event };
  } catch (error) {
    await runtime.close();
    throw error;
  }
}

contract(["AGENT-001", "BOOK-002", "BOOK-009", "BOOK-011"], "signed scheduling checks live grants, slots, corrections and retained receipts, and queues each notice once", async () => {
  const r = await fixture();
  const { call, ok, event, input } = r;
  const create = "bookings.create", move = "bookings.reschedule", mark = "bookings.attendance";
  const slots = async () => (await ok("availability.slots", { eventTypeId: event.id, week: at(12).slice(0, 10) }, "availability")).slots;
  const refused = async (code, ...args) => assert.equal(errorCode(await call(...args)), code);
  try {
    const handshake = await r.mcp("initialize", { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "planner", version: "1" } });
    assert.match(handshake.result.instructions, /dial\.bookings\.outcomes/);
    const { tools } = (await r.mcp("tools/list")).result;
    for (const [name, scope] of [[create, "book"], [move, "reschedule"], [mark, "attendance"], ["bookings.cancel", "cancel"],
      ["availability.slots", "availability"], ["bookings.outcomes", "outcomes"]]) {
      assert.equal(tools.find(tool => tool.name === "dial." + name)?._meta["com.runeditrun/scope"], "dial:" + scope);
    }
    assert.ok((await slots()).some(slot => slot.startAt === at(12)));
    const diagnose = async () => ok("availability.diagnose", { id: event.id, startAt: at(12) }, "read");
    assert.equal((await diagnose()).valid, true);
    const args = input(12);
    for (const scope of ["read", "write", "attendance"]) await refused("insufficient_scope", create, args, scope);
    await refused("invalid_arguments", create, { ...input(12), overrideNoticeAndHorizon: true }, "book");
    await refused("revision_conflict", create, { ...input(12), expected_revision: "obsolete" }, "book");
    await r.adopt(policy([{ id: "live", class: "live", do: "autonomous" }]));
    await refused("policy_unset", create, args, "book");
    await r.adopt(openPolicy());
    const first = await ok(create, args, "book");
    assert.equal(first.state, "confirmed");
    assert.equal((await diagnose()).valid, false);
    assert.ok(!(await slots()).some(slot => slot.startAt === at(12)));
    await refused("slot_invalid", create, input(12), "book");
    await refused("idempotency_conflict", create, { ...args, startAt: at(14) }, "book");
    const other = await ok(create, input(16), "book");
    const reschedule = hour => write({ ...target(first), startAt: at(hour), inviteeTimezone: "UTC" });
    await refused("slot_invalid", move, reschedule(16), "reschedule");
    await refused("visitor_choice_changed", move, { ...reschedule(14), inviteeTimezone: "Asia/Tokyo" }, "reschedule");
    const moved = await ok(move, reschedule(14), "reschedule");
    assert.notEqual(moved.occurrence.id, first.occurrence.id);
    await refused("revision_conflict", "bookings.cancel", write(target(first)), "cancel");
    const cancel = write(target(other));
    await refused("invalid_arguments", "bookings.cancel", { ...cancel, refund: {} }, "cancel");
    assert.equal((await ok("bookings.cancel", cancel, "cancel")).state, "cancelled");
    assert.ok((await slots()).some(slot => slot.startAt === at(16)));
    const missed = () => write({ ...target(moved), status: "no_show", previousMarkedAt: null });
    await refused("not_ended", mark, missed(), "attendance");
    // Only the synthetic clock position changes. Both marks go through the signed Worker.
    const past = new Date(Date.now() - 86400000).toISOString(), end = new Date(Date.parse(past) + 1800000).toISOString();
    await r.db.prepare("UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=?,host_date=? WHERE id=?")
      .bind(past, end, past, end, past.slice(0, 10), moved.occurrence.id).run();
    const absent = await ok(mark, missed(), "attendance");
    await refused("revision_conflict", mark, missed(), "attendance");
    const correction = { ...missed(), status: "attended", previousMarkedAt: absent.attendance.markedAt };
    const corrected = await ok(mark, correction, "attendance");
    await r.restart();
    assert.deepEqual(await ok(mark, correction, "attendance"), corrected);
    assert.deepEqual(await ok(create, args, "book"), first);
    const outcomes = { id: first.id };
    const [row] = (await ok("bookings.outcomes", outcomes, "outcomes")).bookings;
    assert.equal(row.attendance.status, "attended");
    assert.equal(row.occurrence.id, moved.occurrence.id);
    assert.equal(row.inviteeEmail, undefined);
    const detail = await ok("bookings.read", outcomes, "read");
    assert.deepEqual(detail.history.map(h => h.action), ["created", "rescheduled", "attendance_marked", "attendance_marked"]);
    assert.ok(detail.history.every(h => h.actorType === "system" && h.actorId.startsWith("agent:")));
    await r.adopt(policy([{ id: "deny", class: "*", do: "blocked" }]));
    await refused("policy_blocked", create, args, "book");
    await refused("policy_blocked", create, input(17), "book");
    await refused("policy_blocked", "bookings.outcomes", outcomes, "outcomes");
    await r.adopt(autonomousPolicy(), { paused: true });
    await refused("agents_paused", mark, correction, "attendance");
    await r.revoke();
    for (const input of [args, { ...args, idempotency_key: randomUUID() }]) assert.equal((await call(create, input, "book")).status, 401);
    const db = await r.readDatabase();
    assert.equal(await db.prepare("SELECT count(*) AS n FROM bookings").first("n"), 2);
    // Two bookings, one move and one cancellation, each told once. Refusals, retries and attendance add nothing.
    const { results: told } = await db.prepare("SELECT json_extract(payload_json,'$.subject') AS subject FROM delivery_outbox WHERE kind='mail_send' AND json_extract(payload_json,'$.to')='guest@example.invalid' ORDER BY subject").all();
    assert.deepEqual(told.map(row => row.subject.split(":")[0]), ["Booking cancelled", "Confirmed", "Confirmed", "Rescheduled"]);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "EVENT-008", "BOOK-008"], "elected approval waits for a person and cannot override a later restriction or Stop", async () => {
  const r = await fixture();
  const { call, ok, input } = r;
  const count = () => r.db.prepare("SELECT count(*) AS n FROM bookings").first("n");
  try {
    await r.adopt(heldPolicy());
    const args = input(12);
    const held = await call("bookings.create", args, "book");
    assert.equal(held.decision.disposition, "approval");
    assert.equal(await count(), 0);
    assert.equal(errorCode(await call("bookings.approval_decision", {}, "book")), "tool_not_found");
    assert.equal((await r.decide(held)).body.approval.state, "executed");
    const booked = await ok("bookings.create", args, "book");
    assert.equal(await count(), 1);
    const change = write(target(booked));
    const pending = await call("bookings.cancel", change, "cancel");
    assert.equal(pending.decision.disposition, "approval");
    await r.adopt(policy([{ id: "block", class: "*", do: "blocked" }]));
    assert.equal((await r.decide(pending)).body.approval.state, "refused");
    assert.equal(errorCode(await call("bookings.cancel", change, "cancel")), "policy_blocked");
    await r.adopt({ ...policy(["*", "external"].map(id => ({ id: id === "*" ? "review" : "review-mail", class: id, do: "review" }))), reviewers: ["sponsor"] });
    const reviewed = await call("bookings.cancel", write(target(booked)), "cancel");
    assert.equal(reviewed.decision.disposition, "review");
    assert.equal(reviewed.result.structuredContent.state, "cancelled");
    await r.adopt(openPolicy());
    const approval = { id: r.event.id, approval: { required: true, windowHours: 24 } };
    await ok("event.save_approval", write(approval), "write");
    const disable = write({ ...approval, approval: { required: false } });
    assert.equal(errorCode(await call("event.save_approval", disable, "write")), "host_approval_required");
    assert.equal(errorCode(await call("bookings.create", input(14), "book")), "host_approval_required");
    await ok("delivery.preferences_update", write({ bookingMailMuted: true }), "write");
    assert.equal(errorCode(await call("delivery.preferences_update", write({ bookingMailMuted: false }), "write")), "mail_muted");
    await r.stop();
    assert.equal((await call("bookings.create", args, "book")).status, 401);
    assert.equal(await count(), 1);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BOOK-009"], "a refused move on a connected calendar names the invitee's own link, which completes the move", async () => {
  const mails = [];
  const r = await capacityFixture({ calendar: async () => null, interceptMail: async request => { mails.push(await request.json()); } });
  const { call, ok } = r;
  try {
    const booked = await r.visitor(wallTime(monday, "09:00"), { name: "Synthetic guest", email: "guest@example.invalid" });
    const read = () => ok("bookings.read", { id: booked.bookingReference }, "dial:read");
    const move = async () => {
      const args = write({ ...target(await read()), startAt: wallTime(monday, "10:30"), inviteeTimezone: zone });
      const refused = await call("bookings.reschedule", args, "dial:reschedule");
      assert.equal(errorCode(refused), "calendar_write_required");
      return JSON.stringify(refused);
    };
    // An email still in the queue is no evidence that the invitee holds the link.
    assert.doesNotMatch(await move(), /manage link/);
    await r.release();
    const settled = async done => {
      for (let wait = 0; wait < 60; wait++) {
        const booking = await read();
        if (done(booking)) return booking;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      assert.fail("Delivery did not settle");
    };
    const sent = kind => booking => booking.calendarState === "succeeded" && booking.deliveries.some(row =>
      row.noticeKind === kind && row.recipientRole === "invitee" && row.state === "succeeded");
    await settled(sent("confirmation"));
    assert.match(await move(), /manage link in their confirmation email/);
    // The invitee's part, with the link from the email they received.
    const link = JSON.stringify(mails).match(/\/manage\/([\w.-]+)/)[1];
    const post = async (path, body) => {
      const response = await r.request(`${r.origin}/api/public/manage/${link}/reschedule${path}`, { method: "POST",
        headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.44" },
        body: JSON.stringify({ startAt: wallTime(monday, "10:30"), inviteeTimezone: zone, ...body }) });
      assert.ok(response.ok, `${path} HTTP ${response.status}`);
      return response.json();
    };
    const { nonce } = await post("/selection", {});
    await post("", { nonce });
    const moved = await settled(sent("reschedule"));
    assert.equal(moved.occurrence.startAt, wallTime(monday, "10:30"));
    // Once they ask to stop, the agent is no longer sent to them.
    await ok("clients.stop", write({ email: "guest@example.invalid" }), "dial:stop");
    const quiet = JSON.stringify(await call("bookings.reschedule", write({ ...target(moved), startAt: wallTime(monday, "09:00"), inviteeTimezone: zone }), "dial:reschedule"));
    assert.match(quiet, /calendar_write_required/);
    assert.match(quiet, /Do not write to the invitee/);
    assert.doesNotMatch(quiet, /manage link/);
    const agreed = { eventTypeId: r.event.id, startAt: wallTime(monday, "09:00"), inviteeTimezone: zone, name: "Second guest", email: "second@example.invalid", answers: {} };
    const direct = await call("bookings.create", write(agreed), "dial:book");
    assert.equal(errorCode(direct), "calendar_write_required");
    assert.match(JSON.stringify(direct), /dial\.booking_links\.offer_times/);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BOOK-011"], "an enabled webhook is named instead of a taken slot or a missing booking", async () => {
  const r = await fixture();
  const { call, ok, input } = r;
  try {
    const booked = await ok("bookings.create", input(12), "book");
    assert.equal(booked.notices.sent, false);
    const now = new Date().toISOString(), past = new Date(Date.now() - 7200000).toISOString(), end = new Date(Date.now() - 5400000).toISOString();
    await r.db.prepare("INSERT INTO webhook_subscriptions (id,endpoint,events_json,scope,secret_ciphertext,created_at,updated_at) VALUES ('hook','https://hook.example.invalid/',?,'workspace','synthetic',?,?)")
      .bind(JSON.stringify(["booking.created.v1", "booking.no-show.v1"]), now, now).run();
    assert.equal(errorCode(await call("bookings.create", input(14), "book")), "webhook_required");
    await r.db.prepare("UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=? WHERE id=?")
      .bind(past, end, past, end, booked.occurrence.id).run();
    const missed = write({ ...target(booked), status: "no_show", previousMarkedAt: null });
    assert.equal(errorCode(await call("bookings.attendance", missed, "attendance")), "webhook_required");
    assert.equal(await r.db.prepare("SELECT count(*) AS n FROM bookings").first("n"), 1);
  } finally { await r.close(); }
});

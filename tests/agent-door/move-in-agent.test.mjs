import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { sourceCalendar } from "./move-in-fixture.mjs";

contract(["DATA-003", "AGENT-001"], "an agent moves a calendar in, follows what still changes at the old scheduler, writes to nobody and takes it back out", async () => {
  const mail = [], r = await reportRuntime({ async interceptMail(request) { mail.push(await request.json()); } });
  r.release();
  try {
    const { booking, files } = sourceCalendar(), key = () => ({ idempotency_key: randomUUID() });
    const call = (tool, args, scope = "dial:move-in") => r.privateTool(`dial.${tool}`, args, scope);
    const ok = async (...args) => { const answer = await call(...args); assert.ok(!errorCode(answer), JSON.stringify(answer.result)); return answer.result.structuredContent; };
    const held = async () => (await r.db.prepare(`SELECT b.id,b.invitee_email AS email,b.state,b.event_type_id AS type,o.start_at AS start,o.end_at AS end FROM bookings b
      JOIN booking_occurrences o ON o.id=b.current_occurrence_id ORDER BY o.start_at`).all()).results;
    const apply = async saved => {
      let step;
      for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await ok("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() });
      assert.equal(step.state, "completed");
    };
    // One plain booking, one on a round robin Dial has no event type for, one whose person brings a guest and has no zone, and a class.
    const list = [booking(1, 0), booking(2, 1, { type: "intro" }), booking(3, 2, { zone: null, guests: ["guest@example.invalid"] }), booking(4, 3, { others: ["Second Person"] }),
      ...Array.from({ length: 6 }, (_, n) => booking(20 + n, 20 + n))];
    const args = { files: files(list) }, seen = await ok("move_in.preview", args);
    assert.deepEqual(seen.bookings, { read: 14, arriving: 9, notHeld: 1, past: 3, cancelled: 1, movedAtSource: 0 });
    assert.equal(seen.notHeld[0].startAt, `${list[3].day}T09:00:00.000Z`);
    // A plan saved with the wrong choice is discarded and saved again.
    const draft = await ok("move_in.prepare", { ...args, choices: { skipEvents: [seen.eventTypes[2].sourceId] }, ...key() });
    assert.equal((await ok("move_in.undo", { jobId: draft.jobId, fingerprint: draft.fingerprint, ...key() })).state, "undone");
    const saved = await ok("move_in.prepare", { ...args, ...key() });
    assert.deepEqual(await held(), [], "a saved plan changes nothing in the schedule");
    assert.equal(errorCode(await call("move_in.apply", { jobId: saved.jobId, fingerprint: "0".repeat(64), ...key() })), "move_in_refused");
    assert.equal(errorCode(await call("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() }, "dial:write")), "insufficient_scope");

    // The company can hold the one step that changes the calendar. Its request shows counts, not customers.
    await r.adopt(heldPolicy());
    const pending = await call("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() });
    assert.equal(pending.result.resultType, "input_required");
    const kept = JSON.stringify((await r.db.prepare("SELECT * FROM agent_door_approvals").all()).results);
    assert.ok(!kept.includes("visitor-0-1") && !kept.includes("guest@example.invalid"));
    assert.deepEqual(await held(), []);
    assert.equal((await r.decide(pending)).body.approval.state, "executed");
    // One decision covers the plan: its later steps do not ask the owner again.
    await apply(saved);
    await r.adopt(autonomousPolicy());
    const first = await held(), arrives = [...list.slice(0, 3), ...list.slice(4)];
    assert.deepEqual(first.map(row => [row.email, row.start]), arrives.map(item => [item.email, `${item.day}T09:00:00.000Z`]));
    assert.equal(first[1].type, null);

    // The old scheduler still owns these bookings, and the agent is told so.
    const { occurrence } = await ok("bookings.read", { id: first[0].id }, "dial:read");
    assert.equal(errorCode(await call("bookings.cancel", { id: first[0].id, occurrenceId: occurrence.id, reason: "Asked by phone", ...key() }, "dial:cancel")), "moved_in_booking");

    // There, the first person moves twice, the second cancels and somebody new books.
    Object.assign(list[0], { cancelled: true, movedTo: "soren-round0-1b" });
    Object.assign(list[1], { cancelled: true });
    const next = list.length + 1;
    list.push(booking(6, 1, { email: "takes-over@example.invalid" }), { ...list[0], ref: "soren-round0-1b", day: booking(0, 4).day, movedTo: "soren-round0-1c" }, { ...list[0], ref: "soren-round0-1c", day: booking(0, 5).day, cancelled: false, movedTo: undefined }, booking(5, 6));
    const later = await ok("move_in.prepare", { files: files(list), ...key() });
    assert.equal(later.mode, "catch-up");
    await apply(later);
    const status = await ok("move_in.status", {});
    assert.deepEqual(status.openDifferences.map(item => [item.bookingId, item.kind]).sort(), [[first[0].id, "moved"], [first[1].id, "cancelled"]].sort());
    assert.deepEqual(status.notHeld.map(item => item.startAt).sort(), [list[1], list[3]].map(item => `${item.day}T09:00:00.000Z`));
    assert.ok(status.oldLinksWithoutDialPage.some(link => link.endsWith("/intro")));
    const settle = (bookingId, action) => call("move_in.settle", { bookingId, action, ...key() });
    assert.equal(errorCode(await settle(first[0].id, "release")), "action_mismatch");
    assert.equal((await settle(first[0].id, "follow")).result.structuredContent.startAt, `${list[next + 1].day}T09:00:00.000Z`);
    assert.equal((await settle(first[1].id, "release")).result.structuredContent.state, "cancelled");
    assert.equal(errorCode(await settle(first[0].id, "follow")), "difference_not_open");
    // Somebody new took the cancelled time there. The same files bring that booking in once the time is free here.
    const taken = await ok("move_in.prepare", { files: files(list), ...key() });
    assert.equal(taken.bookings.arriving, 1);
    await apply(taken);
    assert.equal((await ok("move_in.status", {})).notHeld.length, 1);
    const live = (await held()).filter(row => row.state !== "cancelled");
    assert.deepEqual(live.map(row => row.email), [list[next - 1], list[2], list[next + 1], list[next + 2], ...list.slice(4, next - 1)].map(item => item.email), "each person is held once, at the time that stands");
    const history = (await r.db.prepare("SELECT action,actor_type AS actor FROM booking_history WHERE action<>'created'").all()).results;
    assert.deepEqual(history.map(row => [row.action, row.actor]).sort(), [["cancelled", "system"], ["rescheduled", "system"]]);

    // Attendance counts for a visit without an event type here. Only its synthetic time is aged.
    await r.db.prepare("UPDATE bookings SET event_type_id=NULL WHERE id=?").bind(live[1].id).run();
    await r.db.prepare("UPDATE booking_occurrences SET start_at='2026-01-05T09:00:00.000Z',end_at='2026-01-05T09:45:00.000Z' WHERE booking_id=?").bind(live[1].id).run();
    const visit = await ok("bookings.read", { id: live[1].id }, "dial:read");
    await ok("bookings.attendance", { id: live[1].id, occurrenceId: visit.occurrence.id, status: "attended", note: "The host said so", previousMarkedAt: null, ...key() }, "dial:attendance");

    await r.scheduled();
    // The owner alone is asked for the approvals above. Nothing is queued about any visit.
    assert.equal((await r.db.prepare("SELECT count(*) AS n FROM delivery_outbox WHERE json_extract(payload_json,'$.messageKind') IS NOT 'approvals_waiting' OR json_extract(payload_json,'$.recipientRole') IS NOT 'operator'").first("n")), 0);
    assert.deepEqual([mail, r.calls], [[], []]);
    // Undo takes back what the catch-up added and nothing else.
    const undone = await ok("move_in.undo", { jobId: taken.jobId, fingerprint: taken.fingerprint, ...key() });
    assert.equal(undone.state, "undone");
    assert.ok(!(await held()).some(row => row.email === list[next - 1].email));
    await r.stop();
    assert.ok(errorCode(await call("move_in.preview", args)), "Stop ends the agent's access to the import");
  } finally { await r.close(); }
});

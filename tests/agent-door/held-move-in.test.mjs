import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { capture } from "../move-in/clinic/company.mjs";
import { eventInput } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const day = 86400000;
const approving = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules,
  { id: "live", class: "live", do: "approval", approver: ["sponsor"], wait: "P30D" }] });

contract(["DATA-003", "AGENT-001"], "a move-in approved 29 days later runs once, refuses with the reason when a time was taken since, and a new capture carries what changed at the source", async () => {
  const mail = [], r = await reportRuntime({ movableClock: true, async interceptMail(request) { mail.push((await request.json()).personalizations[0].to[0].email); } });
  r.release();
  try {
    const started = Date.now(), date = offset => new Date(started + offset * day).toISOString().slice(0, 10);
    const booking = (n, offset, extra = {}) => ({ ref: `soren-held-${n}`, host: "soren", type: "posture", name: `Synthetic Visitor ${n}`, email: `held-${n}@example.invalid`,
      day: date(offset), time: "10:00", zone: "Europe/London", ...extra });
    const files = list => capture("soren", list, { capturedAt: new Date(r.now()).toISOString() }).map(({ name, bytes }) => ({ name, text: bytes.toString("utf8") }));
    const key = () => ({ idempotency_key: randomUUID() });
    const call = (tool, args, scope = "dial:move-in") => r.privateTool(`dial.${tool}`, args, scope);
    const ok = async (...args) => { const answer = await call(...args); assert.ok(!errorCode(answer), JSON.stringify(answer.result ?? answer)); return answer.result.structuredContent; };
    const held = async () => (await (await r.readDatabase()).prepare(`SELECT b.invitee_email AS email,b.state,b.imported,o.start_at AS start FROM bookings b
      JOIN booking_occurrences o ON o.id=b.current_occurrence_id WHERE b.state<>'cancelled' ORDER BY o.start_at,b.invitee_email`).all()).results;
    const emails = async () => (await held()).map(row => row.email);
    const finish = async saved => {
      for (let n = 0; n < 20; n++) {
        const step = await ok("move_in.apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() });
        if (step.state === "completed") return;
      }
      assert.fail("the move did not finish");
    };
    /** Ask for the first apply step, to be answered later. */
    const hold = async saved => {
      await r.adopt(approving());
      const args = { jobId: saved.jobId, fingerprint: saved.fingerprint, ...key() }, pending = await call("move_in.apply", args);
      const approval = pending.result._meta["com.runeditrun/approval"];
      assert.ok(Date.parse(approval.expires_at) - r.now() > 29.9 * day, "the request waits 30 days");
      const path = "/agents/api/approvals/" + approval.id;
      const decide = async () => {
        const view = (await (await r.api(path)).json()).approval;
        const body = await (await r.api(`${path}/approve`, { method: "POST", body: JSON.stringify({ revision: view.revision, summary_sha256: view.summary_sha256 }) })).json();
        return body.approval?.code ?? body.approval?.state ?? body.code;
      };
      return { id: approval.id, decide, again: () => call("move_in.apply", args) };
    };

    await ok("profile.save", { handle: "soren", name: "Søren Møller", title: "Physiotherapist", biography: "Posture and desk work.", timezone: "Europe/London", focusAreas: [], socialProof: [], ...key() }, "dial:write");
    const event = await ok("event.create", { ...eventInput("consult"), durationMinutes: 45, bookingHorizonDays: 365,
      availability: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute: 360, endMinute: 1200 })), ...key() }, "dial:write");
    await ok("event.publish", { id: event.id, ...key() }, "dial:write");

    // One visit falls due while the request waits.
    const list = [booking(1, 10), booking(2, 100), booking(3, 101), booking(4, 102)];
    const first = await ok("move_in.prepare", { files: files(list), ...key() });
    const lost = await hold(first);
    // Somebody takes one of its times here while the owner has not answered.
    await r.adopt(openPolicy());
    await ok("bookings.create", { eventTypeId: event.id, startAt: `${list[2].day}T09:00:00.000Z`, inviteeTimezone: "Europe/London", name: "Walk In", email: "walk-in@example.invalid", answers: {}, ...key() }, "dial:book");
    assert.ok((await emails()).includes("walk-in@example.invalid"));

    await r.moveClock(29 * day);
    await r.adopt(approving());
    const answer = await lost.decide();
    assert.equal(answer, "move_in_refused");
    const reason = JSON.parse((await lost.again()).result.content[0].text), takenAt = `${list[2].day}T09:00:00.000Z`;
    assert.ok(reason.message.includes(takenAt) && /undo/.test(reason.next), JSON.stringify(reason));
    assert.equal((await emails()).filter(email => email === list[2].email).length, 0, "the taken time is not held twice");
    for (let n = 0, state; state !== "undone"; n++) {
      assert.ok(n < 20, "the undo finishes");
      ({ state } = await ok("move_in.undo", { jobId: first.jobId, fingerprint: first.fingerprint, ...key() }));
    }
    assert.deepEqual(await emails(), ["walk-in@example.invalid"]);

    // The same files again name what Dial cannot hold. One more visit falls due while this request waits.
    list.push(booking(5, 40));
    const second = await ok("move_in.prepare", { files: files(list), ...key() });
    assert.deepEqual(second.notHeld.map(item => item.startAt), [takenAt]);
    assert.deepEqual([second.bookings.arriving, second.bookings.past], [3, first.bookings.past + 1], "the visit that already passed does not arrive as future");
    const month = await hold(second), { approval: { summary: { items } } } = await (await r.api(`/agents/api/approvals/${month.id}`)).json();
    // The owner is told that a yes starts the move, and which visit stays behind, by service and time and without the client's name.
    assert.ok(items.some(line => /^They arrive in steps/u.test(line)), items.join(" / "));
    assert.ok(items.includes("1 future booking is not held by Dial") && items.some(line => /^Not held: .+, \w+day \d+ \w+ \d{4} at \d\d:\d\d \(Europe\/London\)$/u.test(line)), items.join(" / "));
    await r.moveClock(58 * day);
    await r.adopt(approving());
    assert.equal(await month.decide(), "executed");
    assert.equal(await month.decide(), "executed");
    const receipt = (await month.again()).result;
    assert.equal(receipt._meta["com.runeditrun/receipt"].approval_id, month.id);
    assert.deepEqual((await month.again()).result._meta["com.runeditrun/receipt"], receipt._meta["com.runeditrun/receipt"]);
    await r.adopt(openPolicy());
    if (receipt.structuredContent.state !== "completed") await finish(second);
    const arrived = [list[1].email, "walk-in@example.invalid", list[3].email, list[4].email];
    assert.deepEqual((await emails()).sort(), arrived.sort(), "each booking is held once");
    const status = await ok("move_in.status", {});
    assert.equal(status.bookings.future, 2, "the visit that fell due while waiting is kept as the past visit it was");

    // What changed at the source meanwhile arrives with a new capture, and nobody is written to.
    Object.assign(list[1], { cancelled: true });
    Object.assign(list[3], { cancelled: true, movedTo: "soren-held-4b" });
    list.push({ ...list[3], ref: "soren-held-4b", day: date(110), cancelled: false, movedTo: undefined });
    const later = await ok("move_in.prepare", { files: files(list), ...key() });
    assert.deepEqual([later.mode, later.bookings.arriving], ["catch-up", 0]);
    await r.adopt(approving());
    // Nothing new to hold is nothing to decide. What it found is asked one by one.
    await finish(later);
    const { openDifferences } = await ok("move_in.status", {});
    const asked = await call("move_in.settle", { bookingId: openDifferences[0].bookingId, action: openDifferences[0].kind === "moved" ? "follow" : "release", ...key() });
    const { approval: { summary } } = await (await r.api(`/agents/api/approvals/${asked.result._meta["com.runeditrun/approval"].id}`)).json();
    // The owner reads the hour on the wall, not the one a computer keeps.
    assert.ok(summary.items.some(line => /^Dial holds \w+day \d+ \w+ \d{4} at \d\d:\d\d \(Europe\/London\)$/.test(line)) && !/\d{4}-\d\d-\d\dT/.test(summary.items.join()), summary.items.join(" / "));
    await r.adopt(openPolicy());
    assert.deepEqual(openDifferences.map(item => item.kind).sort(), ["cancelled", "moved"]);
    for (const { bookingId, kind } of openDifferences) await ok("move_in.settle", { bookingId, action: kind === "moved" ? "follow" : "release", ...key() });
    assert.ok(!(await emails()).includes(list[1].email));
    assert.equal((await held()).find(row => row.email === list[3].email).start, `${date(110)}T09:00:00.000Z`);
    await r.scheduled();
    // Only the Dial booking made here was written to; nothing about a moved-in booking was.
    assert.ok(mail.every(to => !to.startsWith("held-")), mail.join());
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

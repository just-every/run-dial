import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { at, capacityFixture, monday, plus, write, zone } from "./capacity-fixture.mjs";
import { openPolicy } from "./open-policy.mjs";

contract(["AGENT-001", "BOOK-008", "BOOK-009"], "somebody is ill the day before: the client's change limit still holds, and the host's own exception waits for the owner's yes", async () => {
  const r = await capacityFixture();
  const page = async (path, body) => (await r.api(`/agents/api/${path}`, body ? { method: "POST", body: JSON.stringify(body) } : {})).json();
  try {
    await r.release();
    await r.adopt(autonomousPolicy());
    // Every visit is inside the limit, as tomorrow's is on the evening before.
    await r.owner(`event-types/${r.event.id}/booking-policy`, { lockedTimezone: null, rescheduleCutoffMinutes: 365 * 1440, cancellationCutoffMinutes: 365 * 1440, maxInviteeReschedules: null }, "PUT");
    const book = date => r.ok("bookings.create", write({ eventTypeId: r.event.id, startAt: at(date, "09:00"), inviteeTimezone: zone, name: "Ida", email: "ida@example.invalid", answers: {}, notify: false }), "dial:book");
    const read = id => r.ok("bookings.read", { id }, "dial:read");
    const booked = await book(monday), of = { id: booked.id, occurrenceId: booked.occurrence.id, notify: false };
    const move = more => r.call("bookings.reschedule", write({ ...of, startAt: at(monday, "10:30"), inviteeTimezone: zone, reason: "Ana is ill.", ...more }), "dial:reschedule");

    // The client's own request is refused as before, and the answer says how a host decides otherwise.
    const refused = await move();
    assert.equal(errorCode(refused), "policy_blocked");
    assert.match(JSON.stringify(refused), /hostException true and Dial asks the owner first/);

    // The host's exception waits, though nobody is emailed. A No leaves the visit where it is.
    const ask = async answer => {
      const held = answer.result?._meta?.["com.runeditrun/approval"];
      assert.ok(held, JSON.stringify(answer));
      const { approval } = await page(`approvals/${held.id}`);
      return { ...approval, decide: (action, yes) => page(`approvals/${held.id}/${action}`, { revision: approval.revision, summary_sha256: approval.summary_sha256, ...(yes ? { yes } : {}) }) };
    };
    const no = await ask(await move({ hostException: true }));
    assert.ok(no.summary.items.includes("After the client's own time to move it, as the host's exception"), JSON.stringify(no.summary));
    assert.equal((await no.decide("reject")).approval.state, "rejected");
    assert.equal((await read(booked.id)).occurrence.startAt, at(monday, "09:00"));

    const yes = await ask(await move({ hostException: true }));
    const carried = await yes.decide("approve");
    assert.equal(carried.approval.state, "executed");
    const moved = await read(booked.id);
    assert.equal(moved.occurrence.startAt, at(monday, "10:30"));

    // A yes to one move is none to a cancellation.
    const gone = await ask(await r.call("bookings.cancel", write({ id: moved.id, occurrenceId: moved.occurrence.id, notify: false, hostException: true }), "dial:cancel"));
    assert.equal((await gone.decide("approve")).approval.state, "executed");
    assert.equal((await read(booked.id)).state, "cancelled");

    // Where company policy lets agents write to clients freely, no call waits, so the exception stays with the host.
    await r.adopt(openPolicy());
    const second = await book(plus(monday, 1));
    const free = await r.call("bookings.cancel", write({ id: second.id, occurrenceId: second.occurrence.id, notify: false, hostException: true }), "dial:cancel");
    assert.equal(errorCode(free), "policy_blocked");
    // The button sits under More: a host sent to the page without that word does not find it.
    assert.match(JSON.stringify(free), /open More and press Cancel booking/);
    assert.equal((await read(second.id)).state, "confirmed");
  } finally { await r.close(); }
});

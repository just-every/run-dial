import assert from "node:assert/strict";
import { encodeTime } from "ulid";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, capacityFixture, monday, plus, write, zone } from "./capacity-fixture.mjs";

const person = name => ({ name, email: `${name.toLowerCase()}@example.invalid` });

contract(["BOOK-010", "REPORT-001", "PUBLIC-006", "AGENT-001"], "an agent carries each booking change once, links the deal and stops mail to a person who asked", async () => {
  const sent = [];
  const r = await capacityFixture({ interceptMail: async request => { sent.push((await request.json()).personalizations[0].to[0].email); } });
  try {
    const start = Date.now() - 600_000, from = new Date(start).toISOString();
    let settled = 0;
    // Changes wait out slower writes. Date the existing ones a minute back instead of sleeping.
    const settle = async () => {
      const { results } = await r.db.prepare("SELECT id FROM booking_history WHERE id>? ORDER BY id").bind(encodeTime(Date.now() - 30_000, 10)).all();
      for (const { id } of results) await r.db.prepare("UPDATE booking_history SET id=? WHERE id=?")
        .bind(encodeTime(start + ++settled, 10) + id.slice(10), id).run();
    };
    const drain = async (after, limit = 2) => {
      const changes = [];
      for (let more = true; more;) {
        const page = await r.ok("bookings.changes", { after, limit }, "dial:read");
        changes.push(...page.changes);
        ({ more, cursor: after } = page);
      }
      return { changes, cursor: after };
    };
    const link = (args, scope = "dial:link") => r.call("bookings.link_opportunity", write({ installationId: "crm_1", ...args }), scope);

    const buyer = await r.visitor(at(monday, "09:00"), { ...person("Buyer"), attribution: { utm_source: "webinar" } });
    const quiet = await r.visitor(at(plus(monday, 1), "09:00"), person("Quiet"));
    assert.deepEqual((await drain(from)).changes, [], "a change that just happened is held back");
    await settle();
    const first = await drain(from);
    assert.deepEqual(first.changes.map(change => [change.type, change.booking.invitee.email]),
      [["booking.created.v1", "buyer@example.invalid"], ["booking.created.v1", "quiet@example.invalid"]]);
    assert.deepEqual((await drain(first.cursor)).changes, []);

    const id = buyer.bookingReference;
    assert.equal(errorCode(await link({ id, opportunityId: "deal_1", supersedes: null }, "dial:write")), "insufficient_scope");
    const receipt = (await link({ id, opportunityId: "deal_1", supersedes: null })).result.structuredContent;
    assert.equal(errorCode(await link({ id, opportunityId: "deal_2", supersedes: null })), "association_conflict");
    assert.equal(errorCode(await link({ id, installationId: "crm_2", opportunityId: "deal_2", supersedes: receipt.id })), "association_conflict");
    const corrected = (await link({ id, opportunityId: "deal_2", supersedes: receipt.id })).result.structuredContent;
    assert.equal(corrected.revision, 2);

    // The customer moves the call, then misses it. The host corrects a wrong mark.
    const manage = `${r.origin}/api/public/manage/${buyer.manageUrl.split("/").at(-1)}/reschedule`;
    const post = async (path, body) => {
      const response = await r.request(manage + path, { method: "POST", body: JSON.stringify({ startAt: at(monday, "10:30"), inviteeTimezone: zone, ...body }),
        headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.45" } });
      assert.ok(response.ok, path + " " + response.status);
      return response.json();
    };
    await post("", { nonce: (await post("/selection")).nonce });
    const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
    await r.db.prepare(`UPDATE booking_occurrences SET start_at=?, end_at=?, occupied_start_at=?, occupied_end_at=?
      WHERE id=(SELECT current_occurrence_id FROM bookings WHERE id=?)`).bind(ago(90), ago(30), ago(90), ago(30), id).run();
    const occurrenceId = (await r.ok("bookings.outcomes", { id }, "dial:outcomes")).bookings[0].occurrence.id;
    const mark = (status, previousMarkedAt) => r.ok("bookings.attendance", write({ id, occurrenceId, status, previousMarkedAt }), "dial:attendance");
    await mark("no_show", (await mark("attended", null)).attendance.markedAt);
    await settle();
    const second = await drain(first.cursor);
    assert.deepEqual(second.changes.map(change => change.type), ["booking.rescheduled.v1", "booking.attendance.v1", "booking.no-show.v1"]);
    assert.equal(second.changes[0].previousStartAt, at(monday, "09:00"));
    for (const { booking } of second.changes) {
      assert.equal(booking.attendance.status, "no_show");
      assert.equal(booking.opportunityAssociation.opportunityId, "deal_2");
      assert.deepEqual(booking.attribution, { utm_source: "webinar" }, "the source survives the move");
      assert.equal(booking.opportunityAssociation.method, "signed_agent");
    }
    // A lost position replays the same events under the same IDs.
    assert.deepEqual((await drain(from, 100)).changes.map(change => change.eventId),
      [...first.changes, ...second.changes].map(change => change.eventId));

    // Quiet asked to stop while their confirmation is still queued.
    const stop = await r.ok("clients.stop", write({ email: "Quiet@example.invalid" }), "dial:stop");
    assert.deepEqual(stop.stopped.map(row => row.email), ["quiet@example.invalid"]);
    assert.deepEqual(stop.upcoming.map(row => row.id), [quiet.bookingReference]);
    assert.equal(errorCode(await r.call("clients.stop", write({ email: r.email }), "dial:stop")), "teammate_address");
    assert.equal(errorCode(await r.book(at(plus(monday, 2), "09:00"), person("Quiet"))), "blocked");
    // Their other address turns out to be the same person. It is stopped from then on, and nobody else is.
    const other = await r.visitor(at(plus(monday, 3), "09:00"), person("Other"));
    await r.ok("clients.merge", write({ source: "quiet@example.invalid", target: "other@example.invalid" }), "dial:write");
    await r.ok("clients.merge", write({ source: "buyer@example.invalid", target: (await r.visitor(at(plus(monday, 4), "09:00"), person("Colleague"))) && "colleague@example.invalid" }), "dial:write");
    assert.deepEqual((await r.owner("blocked-addresses")).rules.map(rule => rule.value).sort(), ["other@example.invalid", "quiet@example.invalid"]);
    // A silent change must not send the agent to a person who asked to stop.
    const gone = await r.ok("bookings.cancel", write({ id: quiet.bookingReference, occurrenceId: stop.upcoming[0].occurrenceId }), "dial:cancel");
    assert.equal(gone.notices.contactStopped, true);
    assert.match(gone.notices.next, /^Do not write to the invitee/);
    // A moved-in booking's creation has no time in its ID, so it is not a change.
    const start0 = "0".repeat(26);
    await settle();
    const known = (await drain(start0, 100)).changes.map(change => change.booking.id);
    assert.ok(known.includes(other.bookingReference));
    await r.db.prepare("UPDATE bookings SET imported=1 WHERE id=?").bind(other.bookingReference).run();
    assert.deepEqual((await drain(start0, 100)).changes.map(change => change.booking.id), known.filter(value => value !== other.bookingReference));
    await r.db.prepare("UPDATE bookings SET imported=0 WHERE id=?").bind(other.bookingReference).run();
    await r.release();
    const status = async () => (await r.ok("delivery.list", { id: other.bookingReference }, "dial:read")).deliveries
      .find(row => row.noticeKind === "confirmation" && row.recipientRole === "invitee");
    let confirmation = await status();
    for (let tries = 0; confirmation.state !== "failed" && tries < 40; tries++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      confirmation = await status();
    }
    assert.equal(confirmation.lastErrorCode, "recipient_stopped");
    assert.ok(sent.includes("buyer@example.invalid"), "other people still get their mail");
    assert.ok(!sent.includes("quiet@example.invalid") && !sent.includes("other@example.invalid"));
  } finally { await r.close(); }
});

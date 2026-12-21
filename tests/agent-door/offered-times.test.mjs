import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, day, offerFixture, result, write } from "./offer-fixture.mjs";

contract(["AGENT-001", "AUTH-007", "LINK-001", "LINK-002", "BOOK-002"], "a signed offer holds three live times and only the named prospect redeems once", async () => {
  const r = await offerFixture();
  try {
    const args = r.input();
    const { tools } = (await r.mcp("tools/list")).result;
    for (const [verb, scope] of [["offer", "offer"], ["handoff", "offer-handoff"], ["events", "offer-read"], ["outcome", "offer-read"]]) {
      const tool = tools.find(item => item.name === "dial.booking_links." + verb);
      assert.equal(tool?._meta["com.runeditrun/scope"], "dial:" + scope);
      if (verb === "offer") {
        assert.ok(tool.inputSchema.required.includes("prospect"));
        assert.deepEqual(tool.inputSchema.properties.prospect.required.sort(), ["email", "name"]);
      }
    }
    const available = await r.slots();
    assert.ok(args.offeredStarts.every(start => available.includes(start)));
    const answer = await r.call("offer", args);
    const issued = result(answer);
    assert.ok(!JSON.stringify(answer.body).includes(r.prospect.name));
    assert.ok(!JSON.stringify(answer.body).includes(r.prospect.email));
    assert.ok(!JSON.stringify(answer.body).includes("?link="));
    assert.equal(answer.decision.disposition, "autonomous");
    assert.equal(issued.accepted, true);
    assert.equal(issued.dispatch, "none");
    assert.equal(await r.count("booking_links"), 1);
    assert.equal(await r.count("delivery_outbox"), 0);
    const id = issued.id;
    assert.equal((await r.owner("booking-links"))[0].id, id);
    const link = await r.handoff(id);
    await r.privacy(link);
    const held = await r.slots();
    assert.ok(args.offeredStarts.every(start => !held.includes(start)));
    const offered = await r.visit(r.base + "/availability?link=" + link);
    assert.deepEqual(offered.body.slots.map(slot => slot.startAt), args.offeredStarts);
    await r.select(link, at(13), 409);
    await r.select(undefined, at(12), 409);
    const a = await r.select(link, at(12)), b = await r.select(link, at(16));
    await r.confirm({ ...a, email: "test@example.invalid" }, 404);
    await r.confirm({ ...a, name: "Different name" }, 404);
    assert.equal(await r.count("bookings"), 0);
    const claims = await Promise.all([a, b].map(input => r.confirm(input, [201, 404, 409, 410])));
    assert.equal(claims.filter(row => row.status === 201).length, 1);
    const winner = claims.findIndex(row => row.status === 201);
    const bookingId = claims[winner].body.bookingReference;
    assert.ok(bookingId);
    const effects = await r.count("delivery_outbox");
    const recovered = await r.confirm([a, b][winner], 200);
    assert.equal(recovered.body.bookingReference, bookingId);
    assert.equal(await r.count("delivery_outbox"), effects);
    await r.confirm({ ...[a, b][winner], email: "different@example.invalid" }, 409);
    const status = await r.ok("outcome", { id });
    assert.equal(status.state, "used");
    assert.equal(status.booking.id, bookingId);
    assert.equal(status.booking.state, "confirmed");
    assert.equal(status.response, "booked");
    assert.equal(status.delivery, "unknown");
    assert.equal(status.revenue, "unknown");
    const actual = await r.owner("bookings/" + bookingId);
    assert.equal(actual.hostTimezone, "America/New_York");
    assert.equal(actual.inviteeTimezone, "Asia/Tokyo");
    assert.ok(actual.inviteeEmail === r.prospect.email);
    assert.ok((await r.slots()).includes(at(14)));
    await r.select(link, at(14), [404, 409, 410]);
    await r.confirm([a, b][1 - winner], [404, 409, 410]);
    assert.equal(await r.count("bookings"), 1);
    assert.equal(errorCode(await r.call("handoff", { id })), "link_used");
    assert.deepEqual((await r.visit(r.base.replace("/book/", "/events/") + "?link=" + link)).body, { linkState: "used" });
    await r.privacy(link);
    assert.ok(await r.count("delivery_outbox") > 0);
    r.release();
    for (let i = 0; !r.mail.includes("recipient") && i < 80; i++) await delay(100);
    assert.ok(r.mail.includes("recipient"));
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "BASE-AGENT-012", "LINK-002"], "lost creation and handoff replies reconcile on the original grant after restart", async () => {
  const r = await offerFixture();
  try {
    const args = r.input();
    for (const scope of ["read", "write", "availability", "book", "offer-read", "offer-handoff"])
      assert.equal(errorCode(await r.call("offer", args, scope)), "insufficient_scope");
    const deny = async (code, patch) => assert.equal(errorCode(await r.call("offer", write({ ...args, ...patch }))), code);
    await deny("not_found", { hostId: "X".repeat(26) });
    await deny("revision_conflict", { revision: "y".repeat(43) });
    await deny("overlapping_times", { offeredStarts: [at(14), at(12), day + "T12:30:00Z"] });
    await deny("overlapping_times", { offeredStarts: [at(12), at(14), day + "T07:00:00-05:00"] });
    await deny("invalid_arguments", { offeredStarts: [] });
    await deny("invalid_arguments", { offeredStarts: [at(12), at(14), at(16), at(18)] });
    await deny("invalid_arguments", { send: true });
    await deny("invalid_arguments", { prospect: { address: "0".repeat(64), identity: "0".repeat(64), domain: "0".repeat(64) } });
    await deny("invalid_expiry", { expiresAt: new Date(Date.now() - 10000).toISOString() });
    assert.equal(await r.count("booking_links"), 0);
    // Lose the response completely. A different key has no correlation.
    await r.call("offer", args);
    assert.equal(errorCode(await r.call("outcome", { creationKey: randomUUID() })), "not_found");
    const lookup = { creationKey: args.idempotency_key };
    const status = await r.ok("outcome", lookup);
    assert.equal(status.state, "active");
    assert.equal(status.response, "unknown");
    assert.equal(status.booking, null);
    const target = { id: status.id };
    assert.equal(errorCode(await r.call("offer", args, undefined, { claims: { consent: randomUUID() } })), "receipt_unavailable");
    const first = await r.handoff(status.id);
    await r.restart();
    const replay = await r.ok("offer", args);
    assert.equal(replay.id, status.id);
    assert.equal((await r.ok("outcome", lookup)).id, status.id);
    assert.ok(await r.handoff(status.id) === first, "a fresh handoff retrieves the same capability");
    await r.privacy(first);
    assert.equal(errorCode(await r.call("offer", { ...args, prospect: { ...args.prospect, name: "Different" } })), "idempotency_conflict");
    assert.equal(errorCode(await r.call("offer", { ...args, offeredStarts: [at(13), at(15), at(17)] })), "idempotency_conflict");
    assert.equal(errorCode(await r.call("handoff", target, "offer")), "insufficient_scope");
    for (const claims of [{ consent: randomUUID() }, { client_id: randomUUID() }]) {
      for (const verb of ["handoff", "outcome"]) assert.equal(errorCode(await r.call(verb, target, undefined, { claims })), "not_found");
    }
    assert.equal(await r.count("booking_links"), 1);
    const selection = await r.select(first, at(12));
    const revoke = write(target);
    assert.equal((await r.ok("revoke", revoke)).revoked, true);
    assert.equal((await r.ok("revoke", revoke)).revoked, true);
    assert.equal((await r.ok("outcome", target)).state, "revoked");
    await r.confirm(selection, 404);
    assert.equal(errorCode(await r.call("handoff", target)), "not_found");
    assert.ok((await r.slots()).includes(at(12)));
    await r.privacy(first);
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "LINK-002", "AUTH-007", "BASE-AGENT-012"], "two live choices survive a lost reply and reconcile only the redeemed occurrence", async () => {
  const r = await offerFixture();
  try {
    const args = r.input([12, 14]);
    const { tools } = (await r.mcp("tools/list")).result;
    const tool = tools.find(item => item.name === "dial.booking_links.offer_times");
    assert.equal(tool._meta["com.runeditrun/scope"], "dial:offer-times");
    const starts = tool.inputSchema.properties.offeredStarts;
    assert.equal(starts.minItems, 1);
    assert.equal(starts.maxItems, 12);
    assert.equal(errorCode(await r.call("offer", args)), "invalid_arguments");
    for (const scope of ["offer", "write", "offer-handoff", "offer-read", "read"])
      assert.equal(errorCode(await r.call("offer_times", args, scope)), "insufficient_scope");
    const deny = async (code, patch) => assert.equal(errorCode(await r.call("offer_times", write({ ...args, ...patch }))), code);
    await deny("invalid_arguments", { offeredStarts: [] });
    await deny("invalid_arguments", { offeredStarts: Array.from({ length: 13 }, (_, i) => at(i + 10)) });
    await deny("invalid_arguments", { offeredStarts: [day + "T12:00:00"] });
    await deny("invalid_arguments", { send: true });
    await deny("invalid_arguments", { prospect: undefined });
    await deny("overlapping_times", { offeredStarts: [at(12), day + "T07:00:00-05:00"] });
    await deny("overlapping_times", { offeredStarts: [day + "T12:30:00Z", at(12)] });
    await deny("revision_conflict", { revision: "y".repeat(43) });
    await deny("invalid_expiry", { expiresAt: new Date(Date.now() - 10000).toISOString() });
    assert.equal(await r.count("booking_links"), 0);
    const lookup = { creationKey: args.idempotency_key };
    await r.call("offer_times", args);
    await r.restart();
    const { id, state } = await r.ok("outcome", lookup);
    assert.equal(state, "active");
    const answer = await r.call("offer_times", args);
    const replay = result(answer);
    assert.deepEqual(JSON.parse(answer.result.content[0].text), replay);
    for (const privateValue of [r.prospect.email, r.prospect.name, "?link="])
      assert.ok(!JSON.stringify(answer.body).includes(privateValue));
    assert.equal(replay.id, id);
    assert.deepEqual(replay.offeredStarts, args.offeredStarts);
    assert.equal(errorCode(await r.call("offer_times", { ...args, offeredStarts: [at(12)] })), "idempotency_conflict");
    assert.equal(await r.count("booking_links"), 1);
    const link = await r.handoff(id);
    assert.equal(await r.count("delivery_outbox"), 0);
    const offered = await r.visit(r.base + "/availability?link=" + link);
    assert.deepEqual(offered.body.slots.map(slot => slot.startAt), args.offeredStarts);
    await r.select(link, at(16), 409);
    const selection = await r.select(link, at(14));
    await r.confirm({ ...selection, email: "different@example.invalid" }, 404);
    const booking = await r.confirm(selection);
    const outcome = await r.ok("outcome", lookup);
    assert.deepEqual(outcome, await r.ok("outcome", { id }));
    assert.equal(outcome.booking.id, booking.body.bookingReference);
    assert.equal(outcome.booking.occurrence.startAt, at(14));
    assert.equal(outcome.state, "used");
    assert.equal(outcome.dispatch, "none");
    assert.ok((await r.slots()).includes(at(12)));
    await r.select(link, at(12), [404, 409, 410]);
    await r.privacy(link);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "LINK-002", "AVAIL-003"], "one, three and twelve live starts hold exactly the chosen times and a busy last start refuses the whole offer", async () => {
  const r = await offerFixture();
  try {
    const available = await r.slots();
    const hours = Array.from({ length: 12 }, (_, i) => i + 10);
    for (const size of [1, 3, 12]) {
      const args = r.input(hours.slice(0, size));
      assert.ok(args.offeredStarts.every(start => available.includes(start)));
      const { id, offeredStarts, dispatch } = await r.ok("offer_times", args);
      assert.equal(dispatch, "none");
      assert.deepEqual(offeredStarts, args.offeredStarts);
      const link = await r.handoff(id);
      assert.deepEqual((await r.visit(r.base + "/availability?link=" + link)).body.slots.map(s => s.startAt), offeredStarts);
      const held = await r.slots();
      assert.ok(offeredStarts.every(start => !held.includes(start)));
      await r.ok("revoke", write({ id }));
      assert.deepEqual(await r.slots(), available);
      await r.privacy(link);
    }
    const unheld = await r.ok("offer_times", { ...r.input(hours), holdHours: 0 });
    const last = await r.ok("offer_times", r.input([21]));
    assert.equal(errorCode(await r.call("handoff", { id: unheld.id })), "slot_invalid");
    await r.ok("revoke", write({ id: unheld.id }));
    assert.equal(errorCode(await r.call("offer_times", r.input(hours))), "slot_unavailable");
    assert.equal(await r.count("booking_links"), 5);
    assert.ok((await r.slots()).includes(at(10)));
    await r.stop();
    assert.equal((await r.call("offer_times", r.input([10]))).status, 401);
    assert.equal((await r.call("handoff", { id: last.id })).status, 401);
    await r.owner("booking-links/" + last.id + "/revoke", {});
    assert.equal((await r.owner("booking-links")).find(row => row.id === last.id).state, "revoked");
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AVAIL-003", "BOOK-002"], "native and agent claims compete, withdrawal releases buffers, expiry closes an issued selection", async () => {
  const r = await offerFixture();
  try {
    const args = r.input();
    const native = { kind: "single_use", eventTypeId: r.event.id, holdHours: 12, offeredStarts: [day + "T12:30:00.000Z"],
      expiresAt: new Date(Date.now() + 86400000).toISOString() };
    const [agent, human] = await Promise.all([r.call("offer", args),
      r.api("/api/app/booking-links", { method: "POST", body: JSON.stringify(native) })]);
    assert.ok([201, 409].includes(human.status));
    if (human.status === 201) assert.equal(errorCode(agent), "slot_unavailable");
    else assert.ok(result(agent).id);
    assert.equal(await r.count("booking_links"), 1);
    const [winner] = await r.owner("booking-links");
    assert.equal(winner.state, "active");
    assert.ok(!(await r.slots()).includes(at(12)));
    await r.owner("booking-links/" + winner.id + "/revoke", {});
    assert.ok((await r.slots()).includes(at(12)));
    const issued = await r.ok("offer", { ...r.input(), expiresAt: new Date(Date.now() + 90000).toISOString() });
    const link = await r.handoff(issued.id);
    const selection = await r.select(link, at(14));
    const state = await r.ok("outcome", { id: issued.id });
    assert.equal(state.holdUntil, issued.expiresAt);
    // Advance only this disposable record past its deadline.
    await r.db.prepare("UPDATE booking_links SET expires_at=? WHERE id=?")
      .bind(new Date(Date.now() - 1000).toISOString(), issued.id).run();
    assert.equal((await r.ok("outcome", { id: issued.id })).state, "expired");
    assert.equal(errorCode(await r.call("handoff", { id: issued.id })), "link_expired");
    await r.confirm(selection, 410);
    assert.ok((await r.slots()).includes(at(14)));
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AVAIL-002", "BOOK-001", "LINK-002"], "an unheld offer respects remaining group capacity and host-day limits at the final claim", async () => {
  const r = await offerFixture({ groupCapacity: 2, hostDayBookingLimit: 2 });
  try {
    const ordinary = async email => r.confirm({ ...await r.select(undefined, at(12)), name: "Seat holder", email });
    await ordinary("one@example.invalid");
    assert.ok((await r.slots()).includes(at(12)));
    const issued = await r.ok("offer", { ...r.input(), holdHours: 0 });
    const link = await r.handoff(issued.id);
    const selection = await r.select(link, at(12));
    const second = await r.select(link, at(14));
    assert.equal((await r.ok("outcome", { id: issued.id })).holdUntil, null);
    await ordinary("two@example.invalid");
    await r.confirm(selection, 409);
    await r.confirm(second, 409);
    assert.equal(errorCode(await r.call("handoff", { id: issued.id })), "slot_invalid");
    assert.equal(errorCode(await r.call("offer", r.input())), "slot_unavailable");
    assert.equal((await r.ok("outcome", { id: issued.id })).response, "unknown");
    assert.equal(await r.count("bookings"), 2);
    assert.ok(!(await r.slots()).includes(at(12)));
    assert.ok(!(await r.slots()).includes(at(16)));
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AUTH-007"], "native REST offers keep their private first response and separate authority", async () => {
  const r = await offerFixture();
  try {
    const machine = await r.owner("api-credentials", { name: "Disposable local test", hostId: r.host.id,
      scopes: ["offered-times:write"], expiresAt: new Date(Date.now() + 86400000).toISOString() }, 201);
    const headers = { Authorization: "Bearer " + machine.secret, Origin: r.origin, "Content-Type": "application/json" };
    const path = r.origin + "/api/v1/offered-times";
    const events = await r.request(path + "/events", { headers });
    assert.equal(events.status, 200);
    assert.equal((await events.json()).data.find(e => e.id === r.event.id).minimumSpacingMinutes, 50);
    const issue = async (starts, key, status) => {
      const response = await r.request(path, { method: "POST", headers: { ...headers, "Idempotency-Key": key },
        body: JSON.stringify({ eventTypeId: r.event.id, offeredStarts: starts }) });
      assert.equal(response.status, status);
      return response.json();
    };
    await issue([at(12), at(14)], randomUUID(), 400);
    await issue([at(12), at(14), at(16), at(18)], randomUUID(), 400);
    await issue([at(12), day + "T12:30:00Z", at(14)], randomUUID(), 400);
    const { offeredStarts, idempotency_key } = r.input();
    const { id, url } = await issue(offeredStarts, idempotency_key, 201);
    const link = new URL(url).searchParams.get("link");
    assert.ok(link);
    const receipt = await issue(offeredStarts, idempotency_key, 201);
    assert.equal(receipt.id, id);
    assert.equal(receipt.linkShown, false);
    assert.ok(!Object.hasOwn(receipt, "url"));
    assert.equal(errorCode(await r.call("handoff", { id })), "not_found");
    assert.equal(errorCode(await r.call("outcome", { id })), "not_found");
    assert.equal(await r.count("booking_links"), 1);
    await r.confirm(await r.select(link, at(12)));
    assert.equal((await r.owner("booking-links"))[0].state, "used");
    assert.equal(await r.count("bookings"), 1);
    await r.privacy(link);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

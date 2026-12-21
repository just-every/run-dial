import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, day, offerFixture, result, write } from "./offer-fixture.mjs";

const path = "/api/app/booking-links/recover-offer";
const lookup = ({ idempotency_key: creationKey, eventTypeId, revision, prospect, offeredStarts }) =>
  ({ creationKey, eventTypeId, revision, prospect, offeredStarts });
const withdraw = (r, id, status) => r.owner("booking-links/" + id + "/revoke", {}, status);

async function recover(r, input, status = 200) {
  const response = await r.api(path, { method: "POST", body: JSON.stringify(lookup(input)) });
  assert.equal(response.status, status);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const body = await response.json();
  for (const value of [input.idempotency_key, input.prospect.name, input.prospect.email, input.revision, "?link="])
    assert.ok(!JSON.stringify(body).includes(value));
  if (status === 200) {
    assert.deepEqual(Object.keys(body).sort(), ["bookingId", "consumedAt", "eventTypeId", "expiresAt", "holdActive",
      "holdUntil", "id", "proposedStarts", "state"]);
    assert.deepEqual(body.proposedStarts, input.offeredStarts.map(start => new Date(start).toISOString()));
    assert.equal(body.eventTypeId, input.eventTypeId);
  } else assert.equal(body.error.code, "offer_not_found");
  return body;
}

contract(["LINK-002", "AGENT-001", "AUTH-007"], "only the sponsoring native owner can resolve a lost creation across consent changes", async () => {
  let invitation;
  const r = await offerFixture({}, mail => {
    invitation = mail.content.map(part => part.value).join("\n").match(/\/auth\/confirm\?token=([\w-]+)/)?.[1];
  });
  try {
    const args = { ...r.input([14, 12]), holdHours: 0 };
    await r.call("offer_times", args); // Discard the entire reply. No handoff.
    const twin = await r.ok("offer_times", write(args));
    await r.revoke();
    await r.restart();
    const key = { creationKey: args.idempotency_key };
    assert.equal((await r.call("outcome", key)).status, 401);
    const fresh = { claims: { consent: randomUUID() } };
    assert.equal(errorCode(await r.call("outcome", key, undefined, fresh)), "not_found");
    const body = JSON.stringify(lookup(args));
    const headers = { Origin: r.origin, "Content-Type": "application/json" };
    assert.equal((await r.request(r.origin + path, { method: "POST", headers, body })).status, 401);
    await r.owner("booking-links/recover-offer", { ...lookup(args), id: twin.id }, 400);
    for (const patch of [{ idempotency_key: randomUUID() }, { revision: "a".repeat(43) },
      { eventTypeId: "X".repeat(26) }, { offeredStarts: [at(12), at(14)] },
      { prospect: { ...args.prospect, name: randomUUID() } }]) await recover(r, { ...args, ...patch }, 404);
    const found = await recover(r, args);
    assert.ok((await r.owner("booking-links")).some(link => link.id === found.id && link.holdUntil === null));
    assert.ok(found.id && found.id !== twin.id);
    assert.equal(found.state, "active");
    assert.equal(found.holdActive, false);
    assert.equal(found.bookingId, null);
    for (const verb of ["outcome", "handoff"])
      assert.equal(errorCode(await r.call(verb, { id: found.id }, undefined, fresh)), "not_found");
    assert.equal(errorCode(await r.call("revoke", write({ id: found.id }), "offer-read", fresh)), "insufficient_scope");
    assert.equal(await r.count("booking_links"), 2);
    const separate = r.input([18]);
    const created = await r.ok("offer_times", separate, undefined, fresh);
    const current = await r.ok("outcome", { creationKey: separate.idempotency_key }, undefined, fresh);
    assert.ok(current.id === created.id && current.id !== found.id);
    assert.equal((await recover(r, separate)).holdActive, true);
    await withdraw(r, created.id);
    assert.equal((await recover(r, separate)).holdActive, false);
    assert.deepEqual(r.mail, []);
    await r.owner("operators", { email: randomUUID() + "@example.invalid" }, 201);
    assert.ok(invitation);
    const signed = await r.request(r.origin + "/auth/confirm", { method: "POST", headers,
      body: JSON.stringify({ token: invitation }) });
    assert.equal(signed.status, 303);
    const cookie = signed.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    assert.equal((await r.request(r.origin + "/api/app/booking-links", { headers: { cookie } })).status, 200);
    const other = await r.request(r.origin + path, { method: "POST", headers: { ...headers, cookie }, body });
    assert.equal(other.status, 404);
    assert.deepEqual(await other.json(), await recover(r, write(args), 404));
    await withdraw(r, found.id);
    assert.equal((await recover(r, args)).state, "revoked");
    assert.equal((await r.owner("booking-links")).find(link => link.id === twin.id).state, "active");
    // Broad write separately authorizes withdrawal by known ID, never private recovery.
    assert.equal((await r.ok("revoke", write({ id: twin.id }), "write", fresh)).revoked, true);
    assert.equal(await r.count("bookings"), 0);
    assert.equal((await r.api("/auth/signout", { method: "POST", body: "{}" })).status, 204);
    assert.equal((await r.api(path, { method: "POST", body })).status, 401);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AGENT-001"], "identical creation keys and context across sponsored agents fail closed", async () => {
  const r = await offerFixture();
  try {
    const args = { ...r.input(), holdHours: 0 };
    await r.ok("offer", args);
    await r.ok("offer", args, undefined, { claims: { act: { sub: randomUUID(), name: "Independent" }, consent: randomUUID() } });
    await recover(r, args, 404);
    assert.deepEqual((await r.owner("booking-links")).map(row => row.state), ["active", "active"]);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AGENT-001", "BOOK-002"], "withdrawal releases a pending hold and denies a captured selection after consent loss", async () => {
  const r = await offerFixture();
  try {
    const args = r.input();
    const issued = await r.ok("offer", args);
    const link = await r.handoff(issued.id);
    const pending = await r.select(link, at(14));
    await r.revoke();
    const found = await recover(r, args);
    assert.ok(Date.parse(found.expiresAt) - Date.now() > 47 * 3600000);
    assert.equal(found.id, issued.id);
    assert.equal(found.holdActive, true);
    assert.equal(found.bookingId, null);
    await r.select(undefined, at(14), 409);
    await withdraw(r, found.id);
    const after = await recover(r, args);
    assert.equal(after.state, "revoked");
    assert.equal(after.holdActive, false);
    await r.confirm(pending, 404);
    await r.select(link, at(14), 404);
    await r.select(undefined, at(14));
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("delivery_outbox"), 0);
    await r.privacy(link);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AGENT-001"], "natural expiry releases a recovered offer without withdrawal", async () => {
  const r = await offerFixture();
  try {
    const args = { ...r.input([12]), expiresAt: new Date(Date.now() + 5000).toISOString() };
    const issued = await r.ok("offer_times", args);
    const link = await r.handoff(issued.id);
    const pending = await r.select(link, at(12));
    await r.revoke();
    await delay(Date.parse(args.expiresAt) - Date.now() + 100);
    const found = await recover(r, args);
    assert.equal(found.state, "expired");
    assert.equal(found.holdActive, false);
    assert.equal(found.holdUntil, args.expiresAt);
    await r.confirm(pending, 410);
    await r.select(undefined, at(12));
    assert.equal(await r.count("bookings"), 0);
    assert.equal(await r.count("delivery_outbox"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["LINK-002", "AGENT-001", "BOOK-002"], "owner reconciles one confirmed result without replay or resending notices", async () => {
  const intercepted = Promise.withResolvers();
  const r = await offerFixture({}, (_mail, destination) => {
    if (destination === "recipient") intercepted.resolve();
  });
  try {
    const args = { ...r.input([16, 12, 14]), holdHours: 0 };
    const issued = await r.ok("offer_times", args);
    const blocker = await r.ok("offer_times", r.input([12]));
    const handoff = await r.call("handoff", { id: issued.id });
    const link = r.privateLink(handoff);
    assert.deepEqual(result(handoff).bookableStarts, [at(16), at(14)]);
    await withdraw(r, blocker.id);
    const picker = await r.visit(r.base + "/availability?week=" + day + "&inviteeTimezone=Asia%2FTokyo&link=" + link);
    assert.deepEqual(picker.body.slots.map(slot => slot.startAt), [at(12), at(14), at(16)]);
    await r.revoke();
    const selected = await r.select(link, at(14));
    assert.equal((await recover(r, args)).bookingId, null);
    assert.equal(await r.count("delivery_outbox"), 0);
    const confirmation = await r.confirm(selected);
    const notices = await r.count("delivery_outbox");
    assert.ok(notices > 0);
    await withdraw(r, issued.id, 404);
    const used = await recover(r, args);
    assert.equal(used.state, "used");
    assert.equal(used.holdActive, false);
    assert.ok(used.bookingId && used.bookingId === confirmation.body.bookingReference);
    const booking = await r.owner("bookings/" + used.bookingId);
    assert.equal(booking.state, "confirmed");
    assert.equal(booking.occurrence.startAt, at(14));
    assert.equal(booking.inviteeTimezone, "Asia/Tokyo");
    assert.equal(booking.hostTimezone, "America/New_York");
    assert.equal(await r.count("bookings"), 1);
    assert.equal(await r.count("delivery_outbox"), notices);
    assert.deepEqual(r.mail, []);
    r.release();
    await Promise.race([intercepted.promise, delay(8000, undefined, { ref: false })]);
    assert.ok(r.mail.includes("recipient"));
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

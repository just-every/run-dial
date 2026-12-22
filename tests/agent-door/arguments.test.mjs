import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const write = args => ({ ...args, idempotency_key: randomUUID() });

contract(["AGENT-001"], "a refused call names the wrong argument, and a write with an unknown argument does not run", async () => {
  const r = await reportRuntime();
  const call = (name, args, scope = "dial:write") => r.tool("dial." + name, args, scope);
  const words = answer => JSON.parse(answer.result.content[0].text);
  try {
    await call("profile.save", write(profile));
    const event = (await call("event.create", write(eventInput("planning")))).result.structuredContent;
    const windows = eventInput().availability;
    const nested = await call("event.replace_availability", write({ id: event.id, windows: windows.with(2, { ...windows[2], startMinute: "9am" }) }));
    assert.equal(errorCode(nested), "invalid_arguments");
    assert.equal(words(nested).field, "windows[2].startMinute");
    assert.match(words(nested).message, /must be a whole number/);
    const hours = write({ id: event.id, windows });
    await call("event.replace_availability", hours);
    await call("event.publish", write({ id: event.id }));

    const startAt = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10) + "T12:00:00.000Z";
    const booking = write({ eventTypeId: event.id, startAt, inviteeTimezone: "UTC", name: "Synthetic guest", email: "guest@example.invalid", answers: {} });
    const count = async () => (await r.readDatabase()).prepare("SELECT count(*) AS n FROM bookings").first("n");
    const unknown = await call("bookings.create", { ...booking, sendInvite: true }, "dial:book");
    assert.equal(errorCode(unknown), "undeclared_arguments");
    assert.deepEqual(words(unknown).arguments, ["sendInvite"]);
    // A name declared only to refuse it is not offered as one the tool takes.
    assert.ok(words(unknown).accepts.includes("startAt") && !words(unknown).accepts.includes("refund"));
    assert.equal(await count(), 0);
    const refund = await call("bookings.create", { ...booking, refund: {} }, "dial:book");
    assert.match(words(refund).message, /refund must be left out/);
    assert.equal((await call("bookings.create", booking, "dial:book")).result.structuredContent.state, "confirmed");
    assert.equal(await count(), 1);
    const read = await call("availability.slots", { eventTypeId: event.id, week: startAt.slice(0, 10), includeBusy: true }, "dial:availability");
    assert.match(read.result.structuredContent._notice, /does not take includeBusy/);
  } finally { await r.close(); }
});

import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { address, askingPolicy, at, practiceOfTwo } from "./practice-of-two.mjs";

contract(["BOOK-004", "BOOK-012", "AGENT-001"], "one message reference never answers a second client with the first one's visit, and a repeat after a cancellation says that nobody is booked and how to book again", async () => {
  const r = await practiceOfTwo();
  try {
    const event = await r.publish("pat", "visit"), ticket = { reference: "helpdesk:T-9" };
    const ask = (name, hours, message = ticket, more = {}) => r.booking(name, at(hours), event, { message, ...more });
    const count = async () => (await r.ok("bookings.list", { person: "pat" })).totalCount;
    const ada = await r.ok("bookings.create", ask("Ada", 50));

    // Bea would have been lost: the answer was Ada's booking, as if all were well.
    const other = await r.call("bookings.create", ask("Bea", 52));
    assert.equal(errorCode(other), "message_used", JSON.stringify(other.result));
    assert.doesNotMatch(JSON.stringify(other.result), new RegExp(`Ada|${address("Ada")}|${ada.id}`));
    assert.match(JSON.stringify(other.result), /nothing was booked or sent for this one.*add # and a short name to message\.reference/s);
    // The same holds when the time she wants is Ada's own, and when the owner would be asked.
    await r.refused("bookings.create", ask("Bea", 50), "message_used");
    await r.adopt(askingPolicy());
    await r.refused("bookings.create", ask("Bea", 52), "message_used");
    await r.adopt({ ...askingPolicy(), rules: [{ id: "all", class: "*", do: "autonomous" }, { id: "mail", class: "external", do: "autonomous" }] });
    assert.equal(await count(), 1);
    // Two agents at the same moment, each with another client: one books, the other is told.
    const [first, second] = await Promise.all([["Cy", 60], ["Dee", 62]].map(([name, hours]) => r.call("bookings.create", ask(name, hours, { reference: "helpdesk:T-10" }))));
    assert.deepEqual([errorCode(first), errorCode(second)].filter(Boolean), ["message_used"]);
    // With a name added she has a visit of her own.
    const bea = await r.ok("bookings.create", ask("Bea", 52, { reference: ticket.reference + "#bea" }));
    assert.notEqual(bea.id, ada.id);
    // The address counts, not how it is written.
    assert.equal((await r.ok("bookings.create", ask("Ada", 54, ticket, { email: "ADA@example.invalid" }))).alreadyMade, true);

    await r.ok("bookings.cancel", r.target(ada));
    const again = await r.ok("bookings.create", ask("Ada", 56));
    assert.deepEqual([again.id, again.state, again.alreadyMade, again.notices.queued], [ada.id, "cancelled", true, false]);
    assert.match(again.notices.next, /has since been cancelled, so they have no visit from it.*book again: add # and a short name to message\.reference/);
    await r.adopt({ ...askingPolicy(), rules: [{ id: "all", class: "*", do: "approval", approver: ["sponsor"], wait: "P30D" }] });
    assert.ok((await r.held("bookings.create", ask("Ada", 56))).items.some(line => /which has since been cancelled\. Nothing more is booked or sent\./.test(line)));
    await r.adopt({ ...askingPolicy(), rules: [{ id: "all", class: "*", do: "autonomous" }, { id: "mail", class: "external", do: "autonomous" }] });
    assert.equal((await r.ok("bookings.create", ask("Ada", 56, { reference: ticket.reference + "#again" }))).state, "confirmed");
  } finally { await r.close(); }
});

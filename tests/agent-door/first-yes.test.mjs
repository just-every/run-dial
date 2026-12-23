import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { autonomousPolicy, seconds, signJws } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { at, capacityFixture, monday, plus, write, zone } from "./capacity-fixture.mjs";
import { openPolicy } from "./open-policy.mjs";

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** The private links are the only part of the mail the owner is not shown. */
const withoutLinks = text => text.replace(/https?:\/\/\S+\/calendar\.ics/g, "[their private calendar link]").replace(/https?:\/\/\S+\/manage\/\S+/g, "[their private link]");

/** A practice under the one open rule most companies have, and the owner's own pages. */
async function practice() {
  const mail = [];
  const r = await capacityFixture({ interceptMail: async request => {
    const { personalizations, subject, content } = await request.json();
    mail.push({ to: personalizations[0].to[0].email, subject, text: content.find(part => part.type === "text/plain").value });
  } });
  const page = async (path, body) => (await r.api(`/agents/api/${path}`, body ? { method: "POST", body: JSON.stringify(body) } : {})).json();
  const to = address => mail.filter(message => message.to === address);
  /** What reached one address, once it holds this many. A moment longer shows that no more follow. */
  const reached = async (address, count) => {
    for (let wait = 0; wait < 40 && to(address).length < count; wait++) await pause(250);
    await pause(500);
    assert.deepEqual(to(address).length, count, `${address}: ${to(address).map(message => message.subject)}`);
    return to(address);
  };
  const waiting = async answer => {
    const held = answer.result?._meta?.["com.runeditrun/approval"];
    assert.ok(held, `waits for the owner: ${JSON.stringify(answer.result ?? answer)}`);
    const { approval } = await page(`approvals/${held.id}`);
    const decide = (action, yes) => page(`approvals/${held.id}/${action}`, { revision: approval.revision, summary_sha256: approval.summary_sha256, ...(yes ? { yes } : {}) });
    return { ...approval, decide };
  };
  const standing = async () => (await page("standing")).standing;
  await r.release();
  await r.adopt(autonomousPolicy());
  return { ...r, mail, page, reached, waiting, standing };
}
const booking = (r, name, date, more = {}) => write({ eventTypeId: r.event.id, startAt: at(date, "09:00"), inviteeTimezone: zone, name, email: `${name.toLowerCase()}@example.invalid`, answers: {}, ...more });

contract(["AGENT-001", "BOOK-002", "NOTIFY-001"], "the first booking an agent mails a client about waits for the owner's yes on the exact words, and a lasting yes lets later ones go until it is taken back", async () => {
  const r = await practice(), create = args => r.call("bookings.create", args, "dial:book");
  const receipt = answer => answer.result._meta["com.runeditrun/receipt"];
  try {
    const listed = async () => (await r.mcp("tools/list")).body.result.tools.find(tool => tool.name === "dial.bookings.create")?._meta["com.runeditrun/standing"];

    // Held: nothing is booked and the client hears nothing. The owner reads the mail as it would go out, without its private links.
    const first = await r.waiting(await create(booking(r, "Ann", monday)));
    assert.equal(first.yes, "standing", "the owner may give a lasting yes");
    assert.deepEqual(first.summary.recipients, ["ann@example.invalid"]);
    assert.match(first.summary.text, /^Subject: Confirmed: /);
    assert.ok(first.summary.items.some(line => line.startsWith("Book Ann with ")) && !JSON.stringify(first.summary).includes("/manage/"), JSON.stringify(first.summary));
    assert.equal(await r.count("bookings"), 0);

    // The owner's Business reads the same words for Today.
    const { signer, business, person } = r.context, iat = seconds(Date.now);
    const pull = await signJws(signer.privateKey, signer.kid, "rer-native-approval-read+jwt", { v: 1, iss: signer.issuer, aud: r.origin, sub: signer.installationId, jti: randomUUID(), iat, exp: iat + 50,
      business, owner: person.sub, manager: r.context.agentId, approval: first.id, decision: first.decision_id });
    const today = await (await r.request(`${r.origin}/api/rer/native-approval-read`, { method: "POST", headers: { "Content-Type": "application/json", "Rer-Business-Today": "v1" }, body: JSON.stringify({ pull }) })).json();
    assert.deepEqual([today.state, today.standing, today.ask?.title, today.ask?.to, today.ask?.text], ["pending", true, "Book a time and tell the invitee", ["ann@example.invalid"], first.summary.text], JSON.stringify(today));
    assert.match(today.ask.allows, /^Agents may book a client /);

    // No: nothing happens, and the next one asks again. Something that cannot be booked never reaches the owner.
    assert.equal((await first.decide("reject")).approval.state, "rejected");
    const asked = await r.count("agent_door_approvals");
    assert.equal(errorCode(await create(booking(r, "Ann", monday, { startAt: at(monday, "03:00") }))), "slot_invalid");
    assert.equal(await r.count("agent_door_approvals"), asked);
    const args = booking(r, "Ann", monday, { message: { reference: "helpdesk:41" } }), again = await r.waiting(await create(args));
    // A second client waits beside her. Neither request reads as replacing the other.
    const beside = await r.waiting(await create(booking(r, "Cleo", plus(monday, 1))));
    assert.ok(!(await (await r.api("/agents")).text()).includes("data-approval-overtaken"));
    assert.equal((await beside.decide("reject")).approval.state, "rejected");

    // A lasting yes, pressed twice: one booking and one mail, in the words the owner saw.
    await Promise.all([again.decide("approve", "standing"), again.decide("approve", "standing")]);
    const [letter] = await r.reached("ann@example.invalid", 1);
    assert.equal(`Subject: ${letter.subject}\n\n${withoutLinks(letter.text)}`, again.summary.text);
    assert.equal(await r.count("bookings"), 1);
    assert.equal(receipt(await create(args)).yes, "standing", "the agent collects its answer with the same key");
    const [given] = await r.standing();
    assert.deepEqual([given.surface, given.in_force], ["dial.booking.confirm", true]);

    // The next one goes without asking. A cancellation is another kind of mail and asks for itself.
    const ben = await create(booking(r, "Ben", plus(monday, 1)));
    assert.equal(receipt(ben)?.standing_approval, given.id, JSON.stringify(ben.result));
    await r.reached("ben@example.invalid", 1);
    const { id, occurrence } = ben.result.structuredContent, cancel = more => write({ id, occurrenceId: occurrence.id, ...more });
    assert.match((await r.waiting(await r.call("bookings.cancel", cancel(), "dial:cancel"))).summary.text, /^Subject: Booking cancelled: /);

    // Taken back: held again. The conversation the owner already answered is not asked about twice, and mail that stays home needs no yes.
    await r.page(`standing/${given.id}/take-back`, {});
    assert.equal((await r.waiting(await create(booking(r, "Dee", plus(monday, 2))))).state, "pending");
    const repeat = await create({ ...args, idempotency_key: randomUUID() });
    assert.equal(repeat.result.structuredContent?.alreadyMade, true, JSON.stringify(repeat.result));
    assert.ok(!errorCode(await r.call("bookings.cancel", cancel({ notify: false }), "dial:cancel")));
    await r.reached("ben@example.invalid", 1);
    await r.reached("ann@example.invalid", 1);

    // A rule of the company's own that names mail to customers is the yes already. Without it the first ask returns.
    await r.adopt(openPolicy());
    assert.ok(!errorCode(await create(booking(r, "Eve", plus(monday, 3)))));
    await r.reached("eve@example.invalid", 1);
    await r.adopt(autonomousPolicy());
    const last = await r.waiting(await create(booking(r, "Fay", plus(monday, 4))));
    assert.equal((await last.decide("approve", "standing")).approval.state, "executed");

    // Stop ends the lasting yes at once, as it ends everything else.
    assert.equal((await listed())?.kinds?.[0]?.yes ?? "standing", "standing");
    await r.stop();
    const stopped = await create(booking(r, "Gus", plus(monday, 5)));
    assert.ok(stopped.status !== 200 || errorCode(stopped), JSON.stringify(stopped));
    assert.equal((await r.standing()).find(row => !row.revoked_at)?.in_force, false);
    assert.equal(await r.count("bookings WHERE invitee_email='gus@example.invalid'"), 0);
  } finally { await r.close(); }
});

contract(["AGENT-001", "NOTIFY-003", "NOTIFY-009", "EVENT-009"], "the owner reads a move and a cancellation in the company's own words, with what the guests get, exactly as they are sent", async () => {
  const r = await practice();
  try {
    await r.adopt(openPolicy());
    await r.owner(`event-types/${r.event.id}/guests`, { guestLimit: 2 }, "PUT");
    const { correspondence } = { correspondence: await r.ok("event.get_correspondence", { id: r.event.id }, "dial:read") };
    await r.ok("event.save_correspondence", write({ id: r.event.id, correspondence: { ...correspondence, templates: { ...correspondence.templates,
      rescheduleSubject: "New time for {invitee first name}", rescheduleBody: "Dear {invitee full name}, we now see you {date and time} for {duration}. {message}" } } }), "dial:write");
    const { bookingReference } = await r.visitor(at(monday, "09:00"), { name: "Ida Holm", email: "ida@example.invalid", guests: ["guest@example.invalid"] });
    await r.reached("ida@example.invalid", 1);
    await r.adopt(autonomousPolicy());
    const current = async () => { const { id, occurrence } = await r.ok("bookings.read", { id: bookingReference }, "dial:read"); return { id, occurrenceId: occurrence.id }; };

    const words = message => `Subject: ${message.subject}\n\n${withoutLinks(message.text)}`;
    const answered = async (tool, scope, args, count) => {
      const request = await r.waiting(await r.call(tool, write({ ...await current(), ...args }), scope));
      assert.deepEqual(request.summary.recipients, ["ida@example.invalid", "guest@example.invalid"]);
      assert.equal((await request.decide("approve")).approval.state, "executed");
      const client = (await r.reached("ida@example.invalid", count)).at(-1), guest = (await r.reached("guest@example.invalid", count)).at(-1);
      assert.equal(request.summary.text, `${words(client)}\n\nTo the guests\n${words(guest)}`);
      return request.summary.text;
    };
    const moved = await answered("bookings.reschedule", "dial:reschedule", { startAt: at(monday, "10:30"), inviteeTimezone: zone, reason: "The room is being painted." }, 2);
    assert.ok(moved.startsWith("Subject: New time for Ida\n\nDear Ida Holm, we now see you ") && moved.includes("The room is being painted."), moved);
    // A yes for one covers that one alone.
    assert.deepEqual(await r.standing(), []);
    await answered("bookings.cancel", "dial:cancel", { reason: "We are closed that day." }, 3);

    // Somebody who asked for no mail gets none, so there is nothing to ask the owner about.
    const quinn = await r.visitor(at(plus(monday, 1), "09:00"), { name: "Quinn", email: "quinn@example.invalid" });
    await r.ok("clients.stop", write({ email: "quinn@example.invalid" }), "dial:stop");
    const { id, occurrence } = await r.ok("bookings.read", { id: quinn.bookingReference }, "dial:read");
    assert.equal((await r.ok("bookings.cancel", write({ id, occurrenceId: occurrence.id }), "dial:cancel")).notices.contactStopped, true);
  } finally { await r.close(); }
});

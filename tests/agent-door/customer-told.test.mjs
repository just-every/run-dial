import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { at, capacityFixture, monday, plus, write, zone } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const target = booking => ({ id: booking.id, occurrenceId: booking.occurrence.id });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Poll until the condition holds, or fail by name. */
async function until(what, done) {
  for (let wait = 0; wait < 80; wait++) {
    const value = await done();
    if (value) return value;
    await pause(250);
  }
  assert.fail(what);
}

contract(["AGENT-001", "NOTIFY-001", "NOTIFY-004", "NOTIFY-003"], "a customer is told once when an agent books, moves or cancels, and the agent never sees the private link", async () => {
  const mail = [];
  const r = await capacityFixture({ interceptMail: async request => {
    const message = await request.json(), text = JSON.stringify(message);
    mail.push({ to: message.personalizations[0].to[0].email, subject: message.subject, link: text.match(/\/manage\/([\w.-]+)/)?.[1] });
  } });
  const told = async subject => {
    await until(subject, () => mail.some(message => message.to === "ann@example.invalid" && message.subject.startsWith(subject)));
    await pause(1000);
    return mail.filter(message => message.to === "ann@example.invalid");
  };
  const ann = { eventTypeId: r.event.id, startAt: at(monday, "09:00"), inviteeTimezone: zone, name: "Ann", email: "ann@example.invalid", answers: {} };
  try {
    await r.release();
    // The company says yes to booking but has not answered for contacting people.
    const unanswered = { ...autonomousPolicy(), rules: ["standard", "live", "sensitive"].map(id => ({ id, class: id, do: "autonomous" })) };
    await r.adopt(unanswered);
    const unset = await r.call("bookings.create", write({ ...ann, notify: true }), "dial:book");
    assert.equal(errorCode(unset), "policy_unset");
    assert.match(JSON.stringify(unset), /"unanswered":\["external"\]/);
    assert.match(JSON.stringify(unset), /Ask the owner to decide whether agents' bookings, moves and cancellations may email the customer/);
    // Booking goes on as it did before agents' bookings sent mail, and the answer says what the owner must decide.
    const early = write({ ...ann, startAt: at(plus(monday, 1), "09:00") }), quiet = await r.ok("bookings.create", early, "dial:book");
    const silent = (answer, decision = true) => {
      assert.equal(answer.notices.queued, false);
      assert.equal(answer.notices.ownerDecision?.class, decision ? "external" : undefined);
      if (decision) assert.ok(answer.notices.next.includes("Tell the invitee") && answer.notices.next.includes(answer.notices.ownerDecision.decideAt));
    };
    silent(quiet);
    const shifted = await r.ok("bookings.reschedule", write({ ...target(quiet), startAt: at(plus(monday, 1), "10:30"), inviteeTimezone: zone }), "dial:reschedule");
    silent(shifted);
    silent(await r.ok("bookings.cancel", write({ ...target(shifted), notify: false }), "dial:cancel"), false);
    // The owner's answer later sends nothing about what is already done, also when a lost call is repeated.
    await r.adopt(openPolicy());
    assert.deepEqual(await r.ok("bookings.create", early, "dial:book"), quiet);
    assert.equal(await r.count("delivery_outbox"), 0);
    // A person's approval covers the mail, and nothing for the customer waits to leave before it. Only the owner is asked.
    await r.adopt(heldPolicy());
    const args = write(ann), held = await r.call("bookings.create", args, "dial:book");
    assert.equal(held.decision.disposition, "approval");
    const askingOwner = "json_extract(payload_json,'$.messageKind') IS 'approvals_waiting' AND json_extract(payload_json,'$.recipientRole') IS 'operator'";
    assert.deepEqual([await r.count("delivery_outbox"), await r.count(`delivery_outbox WHERE ${askingOwner}`)], [1, 1]);
    assert.equal((await r.decide(held)).body.approval.state, "executed");
    await r.adopt(openPolicy());
    const booked = await r.ok("bookings.create", args, "dial:book");
    assert.equal(booked.notices.queued, true);
    assert.equal(booked.notices.sent, false);
    const [confirmation, ...second] = await told("Confirmed");
    assert.deepEqual(second, []);
    assert.ok(confirmation.link);

    const change = write({ ...target(booked), startAt: at(monday, "10:30"), inviteeTimezone: zone });
    const moved = await r.ok("bookings.reschedule", change, "dial:reschedule");
    assert.deepEqual(await r.ok("bookings.reschedule", change, "dial:reschedule"), moved);
    assert.deepEqual((await told("Rescheduled")).map(message => message.subject.split(":")[0]), ["Confirmed", "Rescheduled"]);
    const reminders = async occurrence => (await r.ok("delivery.list", { id: booked.id }, "dial:read")).deliveries
      .filter(row => row.kind === "reminder" && row.occurrenceId === occurrence.occurrence.id).map(row => row.state);
    assert.ok((await reminders(booked)).every(state => state === "failed"));
    assert.ok((await reminders(moved)).length && (await reminders(moved)).every(state => state === "pending"));
    // The reminders of the old time were set aside, not lost. Nobody reads this booking as one whose mail failed.
    assert.ok((await r.ok("bookings.read", { id: booked.id }, "dial:read")).deliveries.every(row => row.state !== "failed"));
    assert.deepEqual((await (await r.api("/api/app/bookings?deliveryFailed=true")).json()).map(row => row.id), []);

    const cancel = write(target(moved)), gone = await r.ok("bookings.cancel", cancel, "dial:cancel");
    await r.ok("bookings.cancel", cancel, "dial:cancel");
    assert.equal((await told("Booking cancelled")).length, 3);
    const list = await r.ok("delivery.list", { id: booked.id }, "dial:read");
    assert.equal(list.deliveries.find(row => row.id === gone.notices.deliveryId).state, "succeeded");
    assert.ok(!JSON.stringify([booked, moved, gone, list]).includes(confirmation.link));

    // The company does not let agents contact people. The agent can still record what somebody else tells the customer.
    await r.adopt({ ...unanswered, rules: [...unanswered.rules, { id: "external", class: "external", do: "blocked" }] });
    const before = await r.count("delivery_outbox");
    assert.equal(errorCode(await r.call("bookings.create", write(ann), "dial:book")), "policy_blocked");
    silent(await r.ok("bookings.create", write({ ...ann, notify: false }), "dial:book"), false);
    assert.equal(await r.count("delivery_outbox"), before);
  } finally { await r.close(); }
});

contract(["PUBLIC-006", "AGENT-001"], "a customer who said stop gets no mail except the answer to what they do themselves", async () => {
  const mail = [];
  const r = await capacityFixture({ interceptMail: async request => {
    const message = await request.json();
    mail.push([message.personalizations[0].to[0].email, message.subject.split(":")[0]]);
  } });
  const quinn = "quinn@example.invalid", toQuinn = () => mail.filter(([to]) => to === quinn).map(([, subject]) => subject);
  try {
    await r.release();
    const [first, second] = [await r.visitor(at(monday, "09:00"), { name: "Quinn", email: quinn }),
      await r.visitor(at(plus(monday, 1), "09:00"), { name: "Quinn", email: quinn })];
    await until("confirmations", () => toQuinn().length === 2);
    const stop = await r.ok("clients.stop", write({ email: quinn }), "dial:stop");
    assert.match(stop.covers, /already queued, reminders/);
    assert.match(stop.notCovered, /own link/);
    assert.deepEqual((await r.ok("clients.stop", write({ email: quinn }), "dial:stop")).stopped, stop.stopped);
    // The agent's change is not something the customer set off.
    const booking = await r.ok("bookings.read", { id: second.bookingReference }, "dial:read");
    const gone = await r.ok("bookings.cancel", write(target(booking)), "dial:cancel");
    assert.equal(gone.notices.contactStopped, true);
    // The customer's part, with the link from their confirmation.
    const response = await r.request(`${r.origin}/api/public/manage/${first.manageUrl.split("/").at(-1)}/cancel`, { method: "POST",
      headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.45" }, body: "{}" });
    assert.equal(response.status, 200);
    await until("the answer to their own cancellation", () => toQuinn().length === 3);
    await pause(1500);
    assert.deepEqual(toQuinn(), ["Confirmed", "Confirmed", "Booking cancelled"]);
    const rows = (await r.ok("delivery.list", { id: second.bookingReference }, "dial:read")).deliveries;
    assert.ok(rows.some(row => row.noticeKind === "cancellation" && row.recipientRole === "invitee" && row.lastErrorCode === "recipient_stopped"));
  } finally { await r.close(); }
});

contract("AGENT-001", "a person has 30 days to answer a held booking, a late or double yes books and mails once, and a No, Stop or withdrawn access ends it", async () => {
  const mail = [], minute = 60000, day = 86400000;
  const r = await capacityFixture({ movableClock: true, interceptMail: async request => {
    mail.push((await request.json()).personalizations[0].to[0].email);
  } });
  const approving = (...extra) => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, ...extra,
    { id: "external", class: "external", do: "approval", approver: ["sponsor"], wait: "P30D" }] });
  const revoked = { consents: [randomUUID()], agents: ["synthetic-dial-gone"] };
  let slot = 0;
  // Every call carries a short key with a consent of its own, as Business issues them.
  const hold = async (name, claims = {}) => {
    const email = `${name}@example.invalid`, date = plus(monday, 35 + Math.floor(slot / 2)), time = slot++ % 2 ? "10:30" : "09:00";
    const args = write({ eventTypeId: r.event.id, startAt: at(date, time), inviteeTimezone: zone, name, email, answers: {} });
    const send = more => r.privateTool("dial.bookings.create", args, "dial:book", { claims: { consent: randomUUID(), ...more } });
    const held = await send(claims), approval = held.result._meta["com.runeditrun/approval"];
    assert.equal(held.decision.disposition, "approval", name);
    assert.ok(Date.parse(approval.expires_at) - r.now() > 30 * day - minute, "the request outlives the key that asked");
    const decide = async (action = "approve") => {
      const path = "/agents/api/approvals/" + approval.id, view = (await (await r.api(path)).json()).approval;
      const body = await (await r.api(`${path}/${action}`, { method: "POST", body: JSON.stringify({ revision: view.revision, summary_sha256: view.summary_sha256 }) })).json();
      return body.approval?.code ?? body.approval?.state ?? body.code;
    };
    const again = async () => {
      const answer = await send();
      return { id: answer.result?._meta?.["com.runeditrun/approval"]?.id, code: errorCode(answer),
        receipt: answer.result?._meta?.["com.runeditrun/receipt"], booking: answer.result?.structuredContent?.id };
    };
    const effects = async () => {
      await pause(750);
      const row = await (await r.readDatabase()).prepare("SELECT count(*) AS n FROM bookings WHERE invitee_email=?").bind(email).first();
      return { booked: row.n, mailed: mail.filter(to => to === email).length };
    };
    return { id: approval.id, decide, again, effects };
  };
  const once = async request => {
    await until("the confirmation", async () => (await request.effects()).mailed === 1);
    assert.deepEqual(await request.effects(), { booked: 1, mailed: 1 });
    const first = await request.again(), second = await request.again();
    assert.equal(first.receipt.approval_id, request.id);
    assert.deepEqual(second.receipt, first.receipt);
    assert.equal(second.booking, first.booking);
    assert.deepEqual(await request.effects(), { booked: 1, mailed: 1 });
  };
  const none = async (request, name) => assert.deepEqual(await request.effects(), { booked: 0, mailed: 0 }, name);
  try {
    await r.release();
    await r.adopt(approving());
    const soon = await hold("six-minutes"), nextDay = await hold("next-day"), month = await hold("month"), late = await hold("too-late");
    const no = await hold("no"), consent = await hold("consent", { consent: revoked.consents[0] });
    const agent = await hold("agent", { act: { sub: revoked.agents[0], name: "Gone", specialist: r.context.surface.specialist } });
    const jti = randomUUID(), exp = Math.floor(r.now() / 1000) + 300, key = await hold("key", { jti, exp });
    const forbidden = await hold("forbidden");

    await r.moveClock(6 * minute);
    // A policy envelope that is late costs the person a second try, not the request.
    const view = (await (await r.request(`${r.origin}/agents/api/approvals/${soon.id}`, { headers: { Cookie: r.cookie } })).json()).approval;
    const unrenewed = await r.request(`${r.origin}/agents/api/approvals/${soon.id}/approve`, { method: "POST",
      headers: { Cookie: r.cookie, Origin: r.origin, "Content-Type": "application/json" },
      body: JSON.stringify({ revision: view.revision, summary_sha256: view.summary_sha256 }) });
    assert.equal((await unrenewed.json()).code, "policy_unavailable");
    assert.equal((await soon.again()).id, soon.id, "the same key under a later key returns the same request");
    assert.equal(await soon.decide(), "executed");
    assert.equal(await soon.decide(), "executed");
    await once(soon);

    await r.moveClock(25 * 60 * minute);
    assert.equal(await no.decide("reject"), "rejected");
    assert.equal(await no.decide(), "rejected");
    // The asking key ended a day ago. Revoking it still closes what it asked for.
    assert.equal(await r.revokeToken(jti, exp), 200);
    await r.adopt(approving(), { revoked });
    for (const [request, name] of [[key, "revoked key"], [consent, "revoked consent"], [agent, "revoked agent"]]) {
      assert.equal(await request.decide(), "approval_authority_lost", name);
      await none(request, name);
    }
    await r.adopt(approving({ id: "external-off", class: "external", do: "blocked" }));
    assert.equal(await forbidden.decide(), "policy_blocked");
    await r.adopt(approving());
    assert.equal(await nextDay.decide(), "executed");
    assert.equal(await nextDay.decide(), "executed");
    await once(nextDay);
    await none(no, "No");
    await none(forbidden, "a policy that now forbids it");

    await r.moveClock(29 * day);
    assert.equal((await month.again()).id, month.id);
    await none(month, "nothing leaves before the yes");
    const answers = await Promise.all([month.decide(), month.decide()]);
    assert.ok(answers.includes("executed"), answers.join());
    assert.equal(await month.decide(), "executed");
    await once(month);

    await r.moveClock(31 * day);
    assert.equal(await late.decide(), "approval_expired");
    assert.equal((await late.again()).code, "approval_expired");
    await none(late, "expired");

    const paused = await hold("paused");
    await r.adopt(approving(), { paused: true });
    await r.adopt(approving());
    assert.equal(await paused.decide(), "approval_authority_lost", "Stop ends it at once, and resuming does not revive it");
    await none(paused, "Stop");
    const unpaired = await hold("unpaired");
    await r.stop();
    assert.equal(await unpaired.decide(), "sponsor_unavailable");
    await none(unpaired, "unpairing");
  } finally { await r.close(); }
});

contract("NOTIFY-005", "each refusal of the managed mail service names its reason and next step, and only a curable one can be retried", async () => {
  const relay = "https://relay.example.invalid/send", calls = [], refusals = {
    off: { error: "business_mail_recipient_forbidden", reason: "outside_mail_off" }, opted: { error: "business_mail_recipient_opted_out" },
    didnot: { error: "business_mail_recipient_did_not_ask" }, reply: { error: "business_mail_reply_address_forbidden" }, other: { error: "business_mail_something_new" } };
  let cured = false;
  const r = await reportRuntime({ bindings: { MAIL_PROVIDER: "rer", MAIL_RELAY_URL: relay }, outbound(request) {
    if (request.url !== relay) return undefined;
    return request.clone().json().then(body => {
      calls.push(body.to);
      const refusal = refusals[body.to.split("@")[0]];
      return refusal && !cured ? Response.json(refusal, { status: 403 }) : Response.json({ accepted: true }, { status: 202 });
    });
  } });
  try {
    const ok = async (name, args, scope) => {
      const answer = await r.privateTool("dial." + name, args, "dial:" + scope);
      assert.ok(answer.result?.structuredContent, name + " " + (errorCode(answer) ?? answer.status));
      return answer.result.structuredContent;
    };
    await ok("profile.save", write(profile), "write");
    const event = await ok("event.create", write(eventInput("planning")), "write");
    await ok("event.replace_availability", write({ id: event.id, windows: eventInput().availability }), "write");
    await ok("event.publish", write({ id: event.id }), "write");
    await r.release();
    const ids = {};
    for (const [index, who] of Object.keys(refusals).entries()) {
      const startAt = new Date(Date.now() + (21 + index) * 86400000).toISOString().slice(0, 10) + "T12:00:00.000Z";
      ids[who] = (await ok("bookings.create", write({ eventTypeId: event.id, startAt, inviteeTimezone: "UTC", name: who, email: who + "@example.invalid", answers: {} }), "book")).id;
    }
    const invitee = async who => (await ok("delivery.list", { id: ids[who] }, "read")).deliveries.filter(row => row.recipientRole === "invitee" && row.kind === "mail_send");
    const refused = {};
    for (const who of Object.keys(refusals)) {
      refused[who] = await until(who + " refused", async () => (await invitee(who)).find(row => row.state === "failed"));
      assert.equal(refused[who].lastErrorCode, refusals[who].error);
      assert.equal(refused[who].lastErrorReason, refusals[who].reason);
    }
    assert.match(refused.off.next, /turn on mail to customers/);
    assert.match(refused.reply.next, /reply address/);
    for (const who of ["opted", "didnot"]) assert.match(refused[who].next, /Do not write to this person again/);
    assert.match(refused.opted.next, /about their own appointment, tell them another way/);
    assert.equal(refused.other.next, undefined);
    assert.notEqual((await ok("delivery.health", {}, "read")).state, "unhealthy");
    // The owner's part, once the cause is gone. An opt-out has no cure.
    cured = true;
    calls.length = 0;
    for (const who of Object.keys(refusals)) {
      const { status } = await r.api(`/api/app/bookings/${ids[who]}/deliveries/${refused[who].id}/retry`, { method: "POST", body: "{}" });
      assert.equal(status, ["opted", "didnot"].includes(who) ? 409 : 202);
    }
    for (const who of ["off", "reply", "other"]) await until(who + " sent", async () => (await invitee(who)).some(row => row.state === "succeeded"));
    for (const [who, count] of Object.entries({ off: 1, reply: 1, other: 1, opted: 0, didnot: 0 }))
      assert.equal(calls.filter(to => to === who + "@example.invalid").length, count, who);
  } finally { await r.close(); }
});

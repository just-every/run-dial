import assert from "node:assert/strict";
import test from "node:test";
import { contract } from "../contract.mjs";
import { at, capacityFixture, monday, plus, visit, write, zone } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";
import { isLetter } from "../../src/core/features/delivery/letters.ts";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(what, done) {
  for (let wait = 0; wait < 80; wait++) {
    const value = await done();
    if (value) return value;
    await pause(250);
  }
  assert.fail(what);
}
const person = name => ({ name, email: `${name.toLowerCase()}@example.test` });
const elsewhere = (email, day = "2026-01-05", said_to = "Platter, the stop link in a letter") => ({ email, at: day, said_to });
/** The two calls, and a poll whose invitations are the letters. */
function company(ok, owner, eventTypeId) {
  let slot = 0;
  const take = (stops, since) => ok("stops.take", write({ stops, ...(since === undefined ? {} : { since }) }), "stops:write");
  const read = since => ok("stops.read", since === undefined ? {} : { since }, "stops:read");
  const poll = async (...names) => {
    const day = plus(monday, 7 + slot++);
    return owner("polls", { eventTypeId, title: "Pick a time", participants: names.map(person), starts: [at(day, "09:00"), at(day, "10:30")],
      closesAt: new Date(Date.now() + 5 * 86400000).toISOString(), hold: false, showTally: false });
  };
  const heldBack = (id, name) => until(`the invitation of ${name} is held back`, async () =>
    (await ok("polls.read", { id }, "dial:read")).participants.find(row => row.name === name).notInvited);
  return { take, read, poll, heldBack };
}

test("only mail about a person's own business is not a letter", () => {
  const mail = (payload, record = {}) => isLetter({ kind: "mail_send", requestId: null, ...record }, { recipientRole: "invitee", ...payload });
  for (const messageKind of ["confirmation", "reschedule", "cancellation", "rescheduleRequest", "receipt", "invoice", "invitation_manage"])
    assert.equal(mail({ messageKind }), false, messageKind);
  assert.equal(mail({}, { kind: "reminder" }), false);
  assert.equal(mail({}, { requestId: "request" }), false);
  assert.equal(mail({ approvalRequestId: "approval" }), false);
  assert.equal(mail({ clientRememberId: "link" }), false);
  assert.equal(mail({ recipientRole: "operator", messageKind: "workflow" }), false);
  for (const payload of [{ messageKind: "workflow" }, { messageKind: "rescheduleRequestReminder" }, { pollParticipantId: "person" }, { messageKind: "something_new" }, {}])
    assert.equal(mail(payload), true, JSON.stringify(payload));
});

contract("PUBLIC-006", "a stop said elsewhere holds back Dial's letters and nothing else, and Dial's own stops travel on", async () => {
  const mail = [];
  const r = await capacityFixture({ interceptMail: async request => {
    const message = await request.json();
    mail.push([message.personalizations[0].to[0].email, message.subject.split(":")[0]]);
  } });
  const to = name => mail.filter(([address]) => address === person(name).email).map(([, subject]) => subject);
  const { take, read, poll, heldBack } = company(r.ok, r.owner, r.event.id);
  try {
    assert.deepEqual(await read(), { stops: [], mark: "dial:0", more: false, address_unknown: 0 });
    assert.deepEqual(await take([], ""), { taken: 0, already: 0, newer_yes: [], unreadable: [], stops: [], mark: "dial:0", more: false, address_unknown: 0 });

    // Lena is booked and invited, and both mails wait, when her stop arrives.
    await r.visitor(at(monday, "09:00"), person("Lena"));
    const first = await poll("Lena", "Otto");
    const taken = await take([elsewhere("Lena <LENA@Example.Test>"), elsewhere("nobody"), elsewhere("x@example.test", "soon"), elsewhere("y@example.test", "2026-01-05", " ")]);
    assert.deepEqual(taken, { taken: 1, already: 0, newer_yes: [], unreadable: [{ row: 1, why: "address" }, { row: 2, why: "day" }, { row: 3, why: "said_to" }] });
    // Said again later, it is listed again: a tool that had her yes in between must hear of it.
    const { mark } = await read();
    assert.equal((await take([elsewhere(" lena@EXAMPLE.test ", "2026-02-01", "Buoy, by phone")])).taken, 1);
    for (const day of ["2026-02-01", "2026-01-31"]) assert.deepEqual(await take([elsewhere(person("Lena").email, day)]), { taken: 0, already: 1, newer_yes: [], unreadable: [] });
    const lena = { email: person("Lena").email, at: "2026-02-01T23:59:59.999Z", said_to: "Buoy, by phone" };
    const known = await read();
    assert.deepEqual([known.stops, (await read(mark)).stops], [[lena], [lena]], "the latest day stands with its words, once");

    await r.release();
    assert.equal(await heldBack(first.id, "Lena"), "This person said on 2026-02-01 that they want no letters (Buoy, by phone). Nothing was sent.");
    await until("the confirmation and the other invitation", () => to("Lena").length && to("Otto").length);
    // She can still book, also through an agent, and hears about it.
    const booked = await r.book(at(plus(monday, 1), "09:00"), person("Lena"));
    assert.ok(booked.result?.structuredContent, errorCode(booked));
    await until("her second confirmation", () => to("Lena").length === 2);
    assert.deepEqual(to("Lena"), ["Confirmed", "Confirmed"]);

    // Dial's own two ways of recording a stop, in the order recorded, without what the asker has just given.
    await r.ok("clients.stop", write({ email: person("Quinn").email }), "dial:stop");
    const rule = await r.owner("blocked-addresses", { kind: "email", value: person("Rita").email });
    const own = await take([elsewhere(person("Sam").email)], known.mark);
    assert.deepEqual(own.stops.map(stop => [stop.email, stop.said_to]), [[person("Quinn").email, "Dial, recorded by an agent"], [person("Rita").email, "Dial, under Blocked addresses"]]);
    assert.ok(own.stops.every(stop => Math.abs(Date.now() - Date.parse(stop.at)) < 120000));
    assert.deepEqual((await read(own.mark)).stops, [], "the mark covers what was given too");
    assert.equal((await r.book(at(plus(monday, 2), "09:00"), person("Quinn"))).result?.structuredContent, undefined, "Dial's own stop still refuses a booking");

    // An owner lifts a stop: an older one does not undo that, a later one does.
    const { letterStops } = await r.owner("blocked-addresses");
    assert.deepEqual(letterStops.map(stop => stop.email), [person("Sam").email, person("Lena").email]);
    await r.owner(`letter-stops/${letterStops[1].position}`, undefined, "DELETE");
    await r.owner(`blocked-addresses/${rule.id}`, undefined, "DELETE");
    const late = await take([elsewhere(person("Lena").email), elsewhere(person("Rita").email)]);
    assert.deepEqual([late.taken, late.already, late.newer_yes.map(yes => yes.email)], [0, 0, [person("Lena").email, person("Rita").email]]);
    assert.ok(late.newer_yes.every(yes => Math.abs(Date.now() - Date.parse(yes.yes_at)) < 120000));
    assert.deepEqual((await read()).stops.map(stop => stop.email), [person("Quinn").email, person("Sam").email]);
    const welcome = await poll("Lena");
    await until("a letter after the yes", () => to("Lena").length === 3);
    assert.equal((await r.ok("polls.read", { id: welcome.id }, "dial:read")).participants[0].notInvited, undefined);
    const again = await take([{ ...elsewhere(person("Lena").email), at: new Date().toISOString() }]);
    assert.equal(again.taken, 1);

    // Erasure leaves the stop without the person.
    const before = await read(), email = person("Lena").email;
    const preview = await r.owner("privacy/preview", { email });
    await r.owner("privacy/erase", { email, confirmation: preview.confirmation, expiresAt: preview.expiresAt });
    const after = await read();
    assert.deepEqual([after.stops, after.address_unknown, after.mark], [before.stops.filter(stop => stop.email !== email), 1, before.mark]);
    assert.equal((await take([elsewhere(email)])).already, 1);
    assert.equal((await take([{ ...elsewhere(email), at: new Date().toISOString() }])).taken, 1);
    const later = await read(after.mark);
    assert.deepEqual([later.stops, later.address_unknown], [[], 1], "said again, it is still only a mark");
    const rows = JSON.stringify((await (await r.readDatabase()).prepare("SELECT * FROM letter_stops").all()).results);
    assert.ok(!rows.includes(email) && rows.includes(person("Quinn").email));
    assert.match(await heldBack((await poll("Lena")).id, "Lena"), /^This person said on \d{4}-\d\d-\d\d that they want no letters\. Nothing was sent\.$/);

    // An apostrophe is part of an address like any other letter.
    const pat = person("Pat.O'Brien");
    assert.equal((await take([elsewhere(`Pat O'Brien <${pat.email}>`)])).taken, 1);
    assert.match(await heldBack((await poll(pat.name)).id, pat.name), /on 2026-01-05 .* Nothing was sent\.$/);

    // A whole old list in one call, all said on one day, and pages that lose nobody.
    const list = Array.from({ length: 1000 }, (_, n) => elsewhere(`old-${n}@example.test`));
    assert.equal((await take(list)).taken, 1000);
    assert.equal((await take(list)).already, 1000);
    const seen = [];
    for (let since = "", page; !page || page.more; since = page.mark) { page = await read(since); assert.ok(page.stops.length <= 1000); seen.push(...page.stops.map(stop => stop.email)); }
    assert.deepEqual(seen, [person("Quinn").email, person("Sam").email, pat.email, ...list.map(stop => stop.email)]);
  } finally { await r.close(); }
});

contract("PUBLIC-006", "the company's mail relay is told of each stop once and asked before each letter", async () => {
  const host = "https://relay.example.invalid/api/managed-mail/", sent = [], told = [], asked = [], stopped = new Map(), refusing = new Set();
  let up = true, relayWaits;
  const dealTold = Promise.withResolvers();
  const r = await reportRuntime({ movableClock: true, bindings: { MAIL_PROVIDER: "rer", MAIL_RELAY_URL: host + "send" }, outbound(request) {
    const url = new URL(request.url);
    if (url.hostname === "cloudflare-dns.com") return Response.json({ Status: 0, Answer: url.searchParams.get("type") === "1" ? [{ type: 1, data: "93.184.216.34" }] : [] });
    if (url.hostname === "sales.example.com") return request.json().then(event => {
      if (event.data?.name === "Nora") dealTold.resolve();
      return Response.json({ connected: true });
    });
    if (!request.url.startsWith(host)) return undefined;
    const path = request.url.slice(host.length);
    return request.clone().json().then(async body => {
      if (path === "outside/opt-outs") await relayWaits;
      if (path === "send") {
        const address = [body.to].flat()[0];
        if (refusing.has(address) && !body.kind) return Response.json({ error: "business_mail_recipient_opted_out" }, { status: 403 });
        sent.push([address, body.subject.split(":")[0]]);
        return Response.json({ accepted: true }, { status: 202 });
      }
      if (path === "outside/opt-outs") told.push({ up, stops: body.opt_outs }); else asked.push(...body.emails);
      if (!up) return new Response("down", { status: 503 });
      if (path === "outside/opt-outs") return Response.json({ invalid: [] });
      const known = body.emails.filter(email => stopped.has(email));
      return Response.json({ outside: "on", opted_out: known, opt_outs: known.map(email => ({ email, at: stopped.get(email) })), sends: [] });
    });
  } });
  const ok = async (name, args, scope) => {
    const answer = await r.privateTool("dial." + name, args, scope);
    assert.ok(answer.result?.structuredContent, name + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  const owner = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const response = await r.api("/api/app/" + path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(response.ok, `${method} ${path} HTTP ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
  const to = name => sent.filter(([address]) => address === person(name).email).map(([, subject]) => subject);
  try {
    await owner("profile", { ...profile, timezone: zone }, "PATCH");
    const event = await owner("event-types", { ...eventInput("visit"), ...visit });
    await owner(`event-types/${event.id}/publish`, {});
    const { take, read, poll, heldBack } = company(ok, owner, event.id);
    await r.release();

    // Recorded while the relay is down, told when it answers again, and never twice.
    up = false;
    const { createdAt } = await owner("blocked-addresses", { kind: "email", value: person("Rita").email });
    await take([elsewhere(person("Sam").email), elsewhere(r.email)]);
    await r.scheduled();
    assert.equal(told.length, 1);
    up = true;
    for (let pass = 0; pass < 3; pass++) await r.scheduled();
    const both = [{ email: person("Rita").email, at: createdAt }, { email: person("Sam").email, at: "2026-01-05T23:59:59.999Z" }];
    assert.deepEqual(told, [{ up: false, stops: both }, { up: true, stops: both }], "the same time again, and not the owner's own address");

    // Somebody told another tool. Dial learns it from the relay when it is about to write.
    stopped.set(person("Ivan").email, "2026-03-01T10:00:00.000Z");
    const letter = await poll("Ivan", "Otto");
    assert.equal(await heldBack(letter.id, "Ivan"), "This person said on 2026-03-01 that they want no letters (The company’s mail relay). Nothing was sent.");
    await until("the other invitation", () => to("Otto").length === 1);
    assert.deepEqual((await read()).stops.at(-1), { email: person("Ivan").email, at: "2026-03-01T10:00:00.000Z", said_to: "The company’s mail relay" });
    await r.scheduled();
    assert.equal(told.length, 2, "what the relay said is not told back");

    // The owner's yes stands in Dial, but the relay keeps the stop, and Dial says so.
    const { letterStops } = await owner("blocked-addresses");
    await owner(`letter-stops/${letterStops.find(stop => stop.email === person("Ivan").email).position}`, undefined, "DELETE");
    const second = await poll("Ivan");
    assert.equal(await heldBack(second.id, "Ivan"), "This person asked not to be written to. Nothing was sent.");
    assert.ok(!(await read()).stops.some(stop => stop.email === person("Ivan").email));

    // The relay does not answer the question but refuses the letter itself.
    up = false;
    refusing.add(person("Nora").email);
    const third = await poll("Nora");
    assert.equal(await heldBack(third.id, "Nora"), "This person asked not to be written to. Nothing was sent.");
    assert.ok(asked.includes(person("Nora").email));
    assert.equal((await read()).stops.at(-1).email, person("Nora").email);
    up = true;

    // Their own appointment is not a letter: nobody is asked, and the confirmation goes.
    const questions = asked.length, headers = { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.47" };
    const post = async (path, body) => {
      const response = await r.request(`${r.origin}/api/public/book/${profile.handle}/${event.slug}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      assert.equal(response.status, 201);
      return response.json();
    };
    const choice = { startAt: at(monday, "09:00"), inviteeTimezone: zone }, { nonce } = await post("/selection", choice);
    await post("/confirm", { ...choice, nonce, answers: {}, ...person("Nora") });
    await until("the confirmation", () => to("Nora").length === 1);
    assert.deepEqual([to("Nora"), asked.length, to("Ivan")], [["Confirmed"], questions, []]);

    // INTEG-004: a relay that gives no answer does not keep the call from the tool with the deals.
    const connection = `https://sales.example.com/api/v1/signals/calls#${"s".repeat(64)}`;
    assert.equal((await owner("sales-connection", { connection, recent: true }, "PUT")).connected, true);
    await r.moveClock(60_000);
    await r.adopt(openPolicy());
    await take([elsewhere(person("Vera").email)]);
    relayWaits = dealTold.promise;
    await r.scheduled();
    assert.equal(told.length, 3);
    await r.scheduled();
    assert.equal(told.length, 3, "the relay answered in time, so it is not told again");

    // Sam says it again later: the relay is told once more. What the relay itself says later is kept and not told back.
    const sam = person("Sam"), stopOf = async name => (await read()).stops.find(stop => stop.email === person(name).email);
    await take([elsewhere(sam.email, "2026-03-03", "Buoy, by phone")]);
    for (let pass = 0; pass < 2; pass++) await r.scheduled();
    assert.deepEqual(told.slice(3), [{ up: true, stops: [{ email: sam.email, at: "2026-03-03T23:59:59.999Z" }] }]);
    refusing.add(sam.email);
    const refused = async (hour, said) => {
      stopped.set(sam.email, said);
      const before = asked.length;
      await ok("bookings.create", write({ eventTypeId: event.id, startAt: at(plus(monday, 1), hour), inviteeTimezone: zone, answers: {}, ...sam }), "dial:book");
      await until("the relay refuses the visit's mail and is asked why", () => asked.length > before);
    };
    await refused("09:00", undefined);
    await pause(500);
    assert.equal((await stopOf("Sam")).at, "2026-03-03T23:59:59.999Z", "a stop without a sure day is never later");
    await refused("10:30", "2026-04-01T10:00:00.000Z");
    await until("the relay's later day", async () => (await stopOf("Sam")).at === "2026-04-01T10:00:00.000Z");
    // Blocked in Dial after a stop said elsewhere: that is a later stop too, and it travels.
    const { mark } = await read(), vera = await owner("blocked-addresses", { kind: "email", value: person("Vera").email });
    assert.deepEqual((await read(mark)).stops, [{ email: person("Vera").email, at: vera.createdAt, said_to: "Dial, under Blocked addresses" }]);
    await r.scheduled();
    assert.deepEqual(told.slice(4), [{ up: true, stops: [{ email: person("Vera").email, at: vera.createdAt }] }]);
  } finally { await r.close(); }
});

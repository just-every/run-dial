import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const scopes = new Map(JSON.parse(readFileSync("agent-surface.json", "utf8")).tools.map(tool => [tool.name, tool.scope]));
const secret = "s".repeat(64), address = "https://sales.example.com/api/v1/signals/calls", minute = 60_000, day = 24 * 60 * minute;

contract("INTEG-004", "a connected deal tool hears of each call once, in order, also after a day away", async () => {
  // The other tool: it checks the signature on the exact body and keeps what it accepted.
  const heard = [];
  let answer = () => Response.json({ id: "x", linked: true }, { status: 201 });
  const r = await reportRuntime({ movableClock: true, interceptMail: async () => {}, outbound(request) {
    const url = new URL(request.url);
    if (url.hostname === "cloudflare-dns.com") return Response.json({ Status: 0, Answer: url.searchParams.get("type") === "1" ? [{ type: 1, data: "93.184.216.34" }] : [] });
    if (url.hostname !== "sales.example.com") return undefined;
    return request.text().then(body => {
      assert.equal(request.method, "POST");
      const signed = createHmac("sha256", secret).update(`${request.headers.get("x-orbit-timestamp")}.${body}`).digest("hex");
      if (signed !== request.headers.get("x-orbit-signature") || !request.url.startsWith(address)) return Response.json({ error: "wrong" }, { status: 401 });
      const event = JSON.parse(body);
      if (!Object.keys(event).length) return answer(event).status < 300 ? Response.json({ connected: true }) : answer(event);
      const response = answer(event);
      if (response.status < 300) heard.push(event);
      return response;
    });
  } });
  let offset = 0;
  try {
    const owner = async (path, body, method = body ? "POST" : "GET", expected = 200) => {
      const response = await r.api("/api/app/" + path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      const text = await response.text();
      assert.equal(response.status, expected, `${method} ${path} ${text}`);
      return text ? JSON.parse(text) : null;
    };
    const run = async (name, args = {}) => {
      const reply = await r.privateTool("dial." + name, { ...args, idempotency_key: randomUUID() }, scopes.get("dial." + name));
      assert.ok(reply.result && !reply.result.isError, name + " " + JSON.stringify(reply));
      return reply.result.structuredContent;
    };
    const wait = async milliseconds => { await r.moveClock(offset += milliseconds); await r.adopt(openPolicy()); };
    // Two scheduled minutes: a change waits 30 seconds, so none can slip in behind the saved place.
    const minutes = async () => { await wait(minute); await r.scheduled(); };
    const at = (days, hour) => new Date(Math.floor(r.now() / day) * day + days * day + hour * 3600000).toISOString();
    r.release();
    await owner("profile", { ...profile, timezone: "Europe/Dublin" }, "PATCH");
    const event = await owner("event-types", eventInput("first-call"), "POST", 201);
    await run("delivery.check");
    await run("event.publish", { id: event.id });
    const book = async (name, startAt) => (await run("bookings.create", { eventTypeId: event.id, startAt, name, email: `${name.toLowerCase()}@example.com`, inviteeTimezone: "Europe/Dublin", answers: {} })).id;
    const place = async id => ({ id, occurrenceId: (await owner("bookings/" + id)).occurrence.id });
    const connect = (connection, expected = 200, recent = false) => owner("sales-connection", { connection, recent }, "PUT", expected);
    const said = () => heard.map(item => [item.type, item.data.name, item.data.call.start]);

    // Before anything is connected Dial works alone and tells nobody.
    assert.deepEqual(await owner("sales-connection"), { connected: false });
    const early = at(2, 10), moved = at(3, 14);
    const anna = await book("Anna", early);
    await minutes();
    assert.deepEqual(heard, []);

    // One pasted text, checked before it is kept.
    assert.match((await connect("https://sales.example.com/x", 400)).error.message, /one # sign/);
    assert.match((await connect(`${address}#${"w".repeat(64)}`, 400)).error.message, /did not accept/);
    answer = () => Response.json({ error: "Invalid event schema." }, { status: 400 });
    assert.match((await connect(`${address}#${secret}`, 400)).error.message, /too old/);
    answer = () => Response.json({}, { status: 503 });
    assert.match((await connect(`${address}#${secret}`, 400)).error.message, /did not answer/);
    assert.deepEqual(await owner("sales-connection"), { connected: false });
    answer = () => Response.json({ id: "x", linked: true }, { status: 201 });
    const status = await connect(`${address}#${secret}`, 200, true);
    assert.deepEqual([status.connected, status.host, status.problem], [true, "sales.example.com", null]);
    assert.ok(!JSON.stringify(status).includes(secret), "The key is not shown again");

    // The last 30 days were asked for, so the call booked before comes too. It says who, when and where to open it, and no more.
    await minutes();
    assert.deepEqual(said(), [["meeting.booked", "Anna", early]]);
    assert.deepEqual(Object.keys(heard[0]).sort(), ["data", "email", "eventId", "occurredAt", "type"]);
    assert.deepEqual(heard[0].data.call, { id: anna, title: "Project planning", start: early, end: new Date(Date.parse(early) + 30 * minute).toISOString(), url: `${r.origin}/app/bookings/${anna}` });
    await minutes();
    assert.equal(heard.length, 1, "Once");

    // The other tool is away for a day. Dial goes on, says so, and then tells everything it missed in the order in which it happened.
    answer = () => { throw new Error("away"); };
    await run("bookings.reschedule", { ...await place(anna), startAt: moved, inviteeTimezone: "Europe/Dublin" });
    await wait(minute);
    const bram = await book("Bram", at(2, 9));
    await minutes();
    const down = await owner("sales-connection");
    assert.equal(down.problem, "unreachable");
    await wait(day);
    await run("bookings.cancel", { ...await place(bram), reason: "Not going ahead" });
    await minutes();
    assert.equal((await owner("sales-connection")).problemSince, down.problemSince, "Since the first miss");
    assert.equal(heard.length, 1);
    answer = () => Response.json({ id: "x", linked: false, held: "Nobody here has this address" }, { status: 201 });
    await minutes();
    assert.deepEqual(said().slice(1), [["meeting.rescheduled", "Anna", moved], ["meeting.booked", "Bram", heard[2].data.call.start], ["meeting.cancelled", "Bram", heard[2].data.call.start]]);
    assert.equal(heard[1].data.call.previousStart, early);
    assert.equal(heard[3].data.call.reason, "Not going ahead");
    assert.equal((await owner("sales-connection")).problem, null);

    // The call is over. One lost answer: the same event goes again word for word, and a repeat the other side knows is passed over.
    await wait(3 * day);
    await owner(`bookings/${anna}/attendance`, { status: "attended", note: "After the call" });
    const lost = [];
    answer = event => { lost.push(event); return Response.json({}, { status: 502 }); };
    await minutes();
    answer = event => { lost.push(event); return Response.json({ error: "Known" }, { status: 409 }); };
    await minutes();
    assert.equal(lost[0].type, "meeting.completed");
    assert.deepEqual(lost.at(-1), lost[0]);
    // A change the other tool will never accept is counted and does not hold up the next one.
    answer = event => event.type === "meeting.booked" ? Response.json({ field: "x" }, { status: 400 }) : Response.json({}, { status: 201 });
    const cleo = await book("Cleo", at(2, 11));
    await wait(minute);
    await run("bookings.cancel", { ...await place(cleo), reason: "Changed plans" });
    await minutes();
    assert.deepEqual([heard.at(-1).type, heard.at(-1).data.name], ["meeting.cancelled", "Cleo"]);
    assert.equal((await owner("sales-connection")).refusedEvents, 1);

    // The other side ends it. A new connection to the same tool goes on where the old one stopped.
    answer = () => Response.json({ error: "Source is not configured." }, { status: 403 });
    await book("Daan", at(3, 11));
    await minutes();
    assert.equal((await owner("sales-connection")).problem, "refused");
    answer = () => Response.json({}, { status: 201 });
    await connect(`${address}-again#${secret}`);
    await minutes();
    assert.deepEqual([heard.at(-1).type, heard.at(-1).data.name], ["meeting.booked", "Daan"]);

    // A disconnected Dial tells nothing.
    const before = heard.length;
    assert.deepEqual(await owner("sales-connection", undefined, "DELETE"), { connected: false });
    await book("Eva", at(3, 12));
    await minutes();
    assert.equal(heard.length, before);
    assert.equal(r.calls.length, 0, "Nobody else was called");
  } finally { await r.close(); }
});

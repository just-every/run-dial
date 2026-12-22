import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { profile, eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

export const write = args => ({ ...args, idempotency_key: randomUUID() });
export const day = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
export const at = hour => day + "T" + hour + ":00:00.000Z";
export const privateField = "com.runeditrun/private-booking-url";
const scopes = { offer: "offer", offer_times: "offer-times", events: "offer-read", outcome: "offer-read", handoff: "offer-handoff", revoke: "write" };

export function result(answer) {
  assert.ok(answer.result?.structuredContent, "expected successful tool, received " + (errorCode(answer) ?? answer.status));
  return answer.result.structuredContent;
}

export async function offerFixture(settings = {}, onMail) {
  const mail = [];
  const prospect = { name: "Prospect " + randomUUID(), email: "test+" + randomUUID() + "@example.invalid" };
  const r = await reportRuntime({ interceptMail: async request => {
    const body = await request.json();
    const to = body.personalizations.flatMap(item => item.to);
    const destination = to.length === 1 && to[0].email === prospect.email ? "recipient" : "other";
    mail.push(destination);
    onMail?.(body, destination);
  } });
  const call = (verb, args, scope = scopes[verb], options) =>
    r.privateTool("dial.booking_links." + verb, args, "dial:" + scope, options);
  const ok = async (...args) => result(await call(...args));
  const owner = async (path, body, status = 200, method = body ? "POST" : "GET") => {
    const response = await r.api("/api/app/" + path, { method, body: JSON.stringify(body) });
    assert.equal(response.status, status, path.split("/")[0] + " HTTP " + response.status);
    if (status !== 204) return response.json();
  };
  const visit = async (path, body, status = 200) => {
    const response = await r.request(r.origin + path, { method: body ? "POST" : "GET",
      headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.123" },
      body: JSON.stringify(body) });
    assert.ok([status].flat().includes(response.status), "visitor HTTP " + response.status);
    return { status: response.status, body: await response.json() };
  };
  try {
    const host = await owner("profile", { ...profile, timezone: "America/New_York" }, 200, "PATCH");
    const event = await owner("event-types", { ...eventInput("prospect"), beforeBufferMinutes: 10, afterBufferMinutes: 10, ...settings }, 201);
    await owner("event-types/" + event.id + "/publish", {});
    const events = await ok("events", {});
    assert.equal(events.hostId, host.id);
    assert.equal(events.hostTimezone, "America/New_York");
    const detail = events.events.find(e => e.eventTypeId === event.id);
    assert.equal(detail?.minimumSpacingMinutes, 50);
    const slots = async () => result(await r.privateTool("dial.availability.slots",
      { eventTypeId: event.id, week: day, inviteeTimezone: "Asia/Tokyo" }, "dial:availability")).slots.map(slot => slot.startAt);
    const input = (hours = [12, 14, 16]) => write({ hostId: host.id, eventTypeId: event.id, revision: detail.revision,
      offeredStarts: hours.map(at), prospect });
    const base = "/api/public/book/" + profile.handle + "/" + event.slug;
    const select = async (link, startAt, status = 201) => {
      const body = { link, startAt, inviteeTimezone: "Asia/Tokyo" };
      const selection = await visit(base + "/selection", body, status);
      return { ...body, nonce: selection.body.nonce, ...prospect, answers: {} };
    };
    const confirm = (body, status = 201) => visit(base + "/confirm", body, status);
    const privateLink = answer => {
      const safe = result(answer);
      const url = answer.result._meta[privateField];
      assert.ok(typeof url === "string" && url.startsWith(r.origin + "/book/" + profile.handle + "/" + event.slug + "?link="));
      assert.ok(!JSON.stringify([safe, answer.result.content]).includes("?link="));
      assert.match(answer.headers.get("cache-control"), /no-store/);
      return new URL(url).searchParams.get("link");
    };
    const handoff = async id => privateLink(await call("handoff", { id }));
    const count = async table => (await r.readDatabase()).prepare("SELECT count(*) AS n FROM " + table).first("n");
    const privacy = async (...values) => {
      const db = await r.readDatabase();
      const needles = [prospect.email, prospect.name, "?link=", ...values];
      for (const table of ["agent_door_audit", "agent_door_calls", "agent_door_reviews", "agent_door_approvals",
        "agent_door_events", "agent_door_usage", "api_request_keys", "booking_links", "booking_link_tokens"]) {
        const data = JSON.stringify((await db.prepare("SELECT * FROM " + table).all()).results);
        assert.ok(needles.every(value => !data.includes(value)), "private data in " + table);
      }
    };
    /** All queued mail except the one that asks the owner to answer a waiting request. */
    const mailBeyondAsking = () => count("delivery_outbox WHERE json_extract(payload_json,'$.messageKind') IS NOT 'approvals_waiting' OR json_extract(payload_json,'$.recipientRole') IS NOT 'operator'");
    return { ...r, prospect, host, event, mail, owner, visit, call, ok, base, slots, input, select, confirm, handoff, privateLink, count, mailBeyondAsking, privacy };
  } catch (error) { await r.close(); throw error; }
}

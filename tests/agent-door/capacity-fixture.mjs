import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { calendarFixtureSecret, connectCalendar } from "./native-calendar.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import providerEdge from "./provider-edge.mjs";
import { reportRuntime } from "./report-runtime.mjs";

export const zone = "America/New_York";
export const write = args => ({ ...args, idempotency_key: randomUUID() });
const utcDay = date => new Date(date + "T12:00:00.000Z");
export const plus = (date, days) => new Date(utcDay(date).getTime() + days * 86400000).toISOString().slice(0, 10);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
/** The next Monday at least two weeks away, clear of notice and of today's clock. */
export const monday = plus(today, 14 + (8 - utcDay(today).getUTCDay()) % 7);
const offset = date => new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
  .formatToParts(utcDay(date)).find(part => part.type === "timeZoneName").value.slice(3);
/** The instant of a New York wall time, on a date whose clock does not change. */
export const at = (date, time) => new Date(`${date}T${time}:00${offset(date)}`).toISOString();
/** The next date on which New York clocks move from one offset to another. */
export function clockChange(from) {
  for (let day = 2; day < 364; day++) if (offset(plus(today, day - 1)) === from && offset(plus(today, day)) !== from) return plus(today, day);
  assert.fail("No clock change in the coming year");
}
const weekdays = (startMinute, endMinute) => [1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, startMinute, endMinute }));

/** A one-hour visit with a quarter hour of travel each side, offered 09:00 to 12:00 New York time except Sundays. */
export const visit = { durationMinutes: 60, slotIncrementMinutes: 30, beforeBufferMinutes: 15, afterBufferMinutes: 15,
  bookingHorizonDays: 365, availability: weekdays(540, 720) };

export async function capacityFixture({ calendar, interceptMail, movableClock } = {}) {
  const secret = randomUUID(), edges = new Map();
  const r = await reportRuntime(calendar ? {
    interceptMail,
    bindings: { GOOGLE_OAUTH_CLIENT_ID: randomUUID(), GOOGLE_OAUTH_CLIENT_SECRET: secret, CALENDAR_WEBHOOK_SECRET: secret },
    // Google's documented wire at the network edge. Only free/busy varies, by the range Dial asks for.
    outbound(request) {
      const { origin, pathname } = new URL(request.url);
      if (!edges.has(origin)) return undefined;
      if (!pathname.endsWith("/freeBusy")) return providerEdge.fetch(request, { fixture: edges.get(origin) });
      return request.clone().json().then(body => calendar(body)).then(answer => answer ?? providerEdge.fetch(request, { fixture: edges.get(origin) }));
    },
  } : { interceptMail, movableClock });
  const call = (name, args, scope, options) => r.privateTool("dial." + name, args, scope, options);
  const ok = async (...args) => {
    const answer = await call(...args);
    assert.ok(answer.result?.structuredContent, args[0] + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  const owner = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const response = await r.api("/api/app/" + path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    assert.ok(response.ok, `${method} ${path} HTTP ${response.status}`);
    return response.status === 204 ? null : response.json();
  };
  try {
    await owner("profile", { ...profile, timezone: zone }, "PATCH");
    const publish = async (slug, settings) => {
      const event = await owner("event-types", { ...eventInput(slug), ...settings });
      await owner(`event-types/${event.id}/publish`, {});
      return event;
    };
    if (calendar) {
      calendarFixtureSecret(secret);
      await connectCalendar({ request: r.request, origin: r.origin, email: r.email, cookie: r.cookie,
        fixtures: { set: async (origin, fixture) => { edges.set(origin, fixture); } },
        data: (path, body, method) => owner(path.replace("/api/app/", ""), body, method) });
    }
    const event = await publish("visit", visit);
    const capacity = (args, scope = "dial:availability") => ok("availability.capacity", { eventTypeId: event.id, ...args }, scope);
    const book = (startAt, person, eventTypeId = event.id) => call("bookings.create",
      write({ eventTypeId, startAt, inviteeTimezone: zone, answers: {}, ...person }), "dial:book");
    /** Another customer, on the public page. */
    const visitor = async (startAt, person) => {
      const headers = { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.44" };
      const base = `${r.origin}/api/public/book/${profile.handle}/${event.slug}`;
      const post = async (path, body) => {
        const response = await r.request(base + path, { method: "POST", headers, body: JSON.stringify(body) });
        assert.equal(response.status, 201);
        return response.json();
      };
      const { nonce } = await post("/selection", { startAt, inviteeTimezone: zone });
      return post("/confirm", { startAt, inviteeTimezone: zone, nonce, answers: {}, ...person });
    };
    const count = async table => (await r.readDatabase()).prepare("SELECT count(*) AS n FROM " + table).first("n");
    return { ...r, call, ok, owner, event, publish, capacity, book, visitor, count };
  } catch (error) { await r.close(); throw error; }
}

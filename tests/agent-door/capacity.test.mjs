import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, capacityFixture, clockChange, monday, plus, visit, write } from "./capacity-fixture.mjs";

const person = name => ({ name: name + " " + randomUUID(), email: name.toLowerCase() + "-" + randomUUID() + "@example.invalid" });
const rules = date => Object.fromEntries(date.excluded.map(item => [item.rule, item.starts]));
const starts = date => date.freeStarts.map(run => [run.firstLocal.host.slice(11, 16), run.lastLocal.host.slice(11, 16), run.starts]);
const both = "dial:availability dial:outcomes";

contract(["AGENT-001", "AVAIL-004", "AVAIL-009"], "an agent reads real capacity, sees only its customer's booking, and is told when a date fills before the promise", async () => {
  const r = await capacityFixture();
  try {
    const sunday = plus(monday, 6), closed = plus(monday, 2);
    await r.ok("event.save_date_override", write({ id: r.event.id, override: { hostDate: closed, mode: "closed", windows: [] } }), "dial:write");
    const before = await r.capacity({ fromDate: monday, throughDate: sunday, inviteeTimezone: "Asia/Tokyo" });
    assert.equal(before.hostTimezone, "America/New_York");
    assert.ok(Math.abs(Date.now() - Date.parse(before.computedAt)) < 60000);
    assert.equal(before.reserved, false);
    assert.equal(before.calendar.state, "not_connected");
    assert.equal(before.next.hold.tool, "dial.booking_links.offer_times");
    assert.equal(before.next.book.tool, "dial.bookings.create");
    assert.deepEqual(before.dates.map(date => date.status), ["free", "free", "not_offered", "free", "free", "free", "not_offered"]);
    const [free] = before.dates;
    assert.deepEqual(starts(free), [["09:00", "11:00", 5]]);
    assert.equal(free.moreBookings, 2);
    assert.deepEqual(free.committed, { bookings: 0, minutes: 0, heldTimes: 0 });
    assert.equal(free.freeStarts[0].firstStartAt, at(monday, "09:00"));
    assert.match(free.freeStarts[0].firstLocal.invitee, /\+09:00$/);
    assert.ok("date_override" in rules(before.dates[2]));
    assert.ok("schedule" in rules(before.dates[6]));

    // One booking takes its own time and the travel either side of it, and nothing more.
    const customer = person("Customer"), other = person("Stranger");
    const booked = (await r.book(at(monday, "10:30"), customer)).result.structuredContent;
    const own = await r.capacity({ fromDate: monday, customerBooking: { id: booked.id } }, both);
    assert.equal(own.dates[0].status, "partly_booked");
    assert.deepEqual(starts(own.dates[0]), [["09:00", "09:00", 1]]);
    assert.deepEqual(own.dates[0].committed, { bookings: 1, minutes: 60, heldTimes: 0 });
    assert.deepEqual(rules(own.dates[0]), { dial_booking: 4, buffer: 1 });
    assert.equal(own.customerBookings.length, 1);
    assert.equal(own.customerBookings[0].startAt, at(monday, "10:30"));
    assert.equal(own.customerBookings[0].committed, true);
    assert.equal(own.next.move.tool, "dial.bookings.reschedule");

    // Between that read and the promise, somebody else takes the last time.
    await r.visitor(at(monday, "09:00"), other);
    const late = await r.book(at(monday, "09:00"), person("Late"));
    assert.ok(["slot_invalid", "slot_taken"].includes(errorCode(late)));
    const after = await r.capacity({ fromDate: monday, customerBooking: { id: booked.id } }, both);
    assert.equal(after.dates[0].status, "full");
    assert.deepEqual(after.dates[0].freeStarts, []);
    assert.equal(after.dates[0].moreBookings, 0);
    assert.equal(after.dates[0].committed.bookings, 2);
    assert.ok(after.computedAt > own.computedAt);
    for (const secret of [other.name, other.email, customer.name, customer.email]) assert.ok(!JSON.stringify([own, after]).includes(secret));

    // The grant decides. Without it there is no answer, and capacity alone never includes a booking.
    const args = { eventTypeId: r.event.id, fromDate: monday };
    assert.equal(errorCode(await r.call("availability.capacity", args, "dial:read")), "insufficient_scope");
    assert.equal(errorCode(await r.call("availability.capacity", { ...args, customerBooking: { id: booked.id } }, "dial:availability")), "insufficient_scope");
    assert.equal(errorCode(await r.call("availability.capacity", { ...args, customerBooking: { id: "0".repeat(26) } }, both)), "not_found");
    assert.equal(errorCode(await r.call("availability.capacity", { ...args, throughDate: plus(monday, 31) }, "dial:availability")), "invalid_arguments");
    await r.adopt({ ...autonomousPolicy(), rules: [{ id: "facts", class: "standard", do: "autonomous" }, { id: "private", class: "sensitive", do: "blocked" }] });
    assert.equal((await r.capacity({ fromDate: monday })).dates[0].status, "full");
    assert.equal(errorCode(await r.call("availability.capacity", { ...args, customerBooking: { id: booked.id } }, both)), "policy_blocked");
    await r.adopt(autonomousPolicy());
    await r.revoke();
    assert.equal((await r.call("availability.capacity", args, "dial:availability")).status, 401);
    assert.equal(await r.count("bookings"), 2);
    assert.equal(await r.count("booking_links"), 0);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "AVAIL-010", "EVENT-011"], "caps, shared seats, holds and clock changes shape the answer", async () => {
  const r = await capacityFixture();
  try {
    const tuesday = plus(monday, 1);
    // Two visits fit the morning. The host will take one a day.
    await r.ok("availability.save_limits", write({ scope: r.event.id, limits: { dayCount: 1, weekCount: null, monthCount: null,
      dayMinutes: null, weekMinutes: null, monthMinutes: null, inviteeGapMinutes: 0 } }), "dial:write");
    const read = async () => (await r.capacity({ fromDate: monday, throughDate: tuesday })).dates;
    assert.deepEqual((await read()).map(date => date.moreBookings), [1, 1]);
    assert.ok((await r.book(at(monday, "11:00"), person("Capped"))).result.structuredContent);
    const [capped, open] = await read();
    assert.equal(capped.status, "full");
    assert.equal(rules(capped).event_day_count, 5);
    assert.equal(open.status, "free");

    // A private offer holds its time without a booking.
    const offers = await r.ok("booking_links.events", {}, "dial:offer-read");
    await r.ok("booking_links.offer_times", write({ hostId: offers.hostId, eventTypeId: r.event.id,
      revision: offers.events.find(event => event.eventTypeId === r.event.id).revision,
      offeredStarts: [at(tuesday, "09:00")], prospect: person("Prospect") }), "dial:offer-times");
    const [, held] = await read();
    assert.equal(held.status, "partly_booked");
    assert.deepEqual(held.committed, { bookings: 0, minutes: 0, heldTimes: 1 });
    assert.deepEqual(starts(held), [["10:30", "11:00", 2]]);

    const shared = await r.publish("class", { ...visit, groupCapacity: 3, availability: [{ weekday: 5, startMinute: 540, endMinute: 600 }] });
    const friday = plus(monday, 4);
    const seats = async () => (await r.capacity({ eventTypeId: shared.id, fromDate: friday })).dates[0];
    assert.equal((await seats()).freeStarts[0].seatsLeft, 3);
    const seat = (await r.book(at(friday, "09:00"), person("Seat"), shared.id)).result.structuredContent;
    const taken = await seats();
    assert.equal(taken.status, "partly_booked");
    assert.equal(taken.freeStarts[0].seatsLeft, 2);
    assert.equal(taken.moreBookings, null);

    // An action is named only while it can work. A webhook on new bookings rules out one that sends nothing, and a cancelled booking cannot move. The address is never called.
    const actions = async () => (await r.capacity({ eventTypeId: shared.id, fromDate: friday, customerBooking: { id: seat.id } }, both)).next;
    const tools = next => [next.hold, next.book, next.move].map(action => action?.tool ?? null);
    assert.deepEqual(tools(await actions()), ["dial.booking_links.offer_times", "dial.bookings.create", "dial.bookings.reschedule"]);
    await r.owner("webhooks", { endpoint: "https://8.8.8.8/synthetic", events: ["booking.created.v1"], scope: "workspace", scopeId: null });
    assert.deepEqual(tools(await actions()), ["dial.booking_links.offer_times", null, "dial.bookings.reschedule"]);
    assert.ok(errorCode(await r.book(at(friday, "09:00"), person("Refused"), shared.id)));
    await r.ok("bookings.cancel", write({ id: seat.id, occurrenceId: seat.occurrence.id }), "dial:cancel");
    assert.deepEqual(tools(await actions()), ["dial.booking_links.offer_times", null, null]);

    // Midnight to 04:00 holds eight half hours on an ordinary date, six in spring and ten in autumn.
    const night = await r.publish("night", { bookingHorizonDays: 365,
      availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 240 })) });
    const on = async date => (await r.capacity({ eventTypeId: night.id, fromDate: plus(date, -1), throughDate: plus(date, 1) })).dates;
    const spring = await on(clockChange("-05:00")), autumn = await on(clockChange("-04:00"));
    const total = dates => dates.map(date => date.freeStarts.reduce((sum, run) => sum + run.starts, 0));
    assert.deepEqual(total(spring), [8, 6, 8]);
    assert.deepEqual(total(autumn), [8, 10, 8]);
    assert.deepEqual(spring.map(date => date.clockChange), [null, { from: "UTC-05:00", to: "UTC-04:00" }, null]);
    assert.deepEqual(autumn.map(date => date.clockChange), [null, { from: "UTC-04:00", to: "UTC-05:00" }, null]);
    assert.match(spring[1].freeStarts[0].firstLocal.host, /T00:00-05:00$/);
    assert.match(spring[1].freeStarts.at(-1).lastLocal.host, /T03:30-04:00$/);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "AVAIL-004", "CAL-006"], "a date whose calendar cannot be read is unknown, never free", async () => {
  let down = "", busy = [];
  const r = await capacityFixture({ calendar(body) {
    if (down && Date.parse(body.timeMax) > Date.parse(down)) return Response.json({ error: { code: 503 } }, { status: 503 });
    return Response.json({ calendars: { [body.items[0].id]: { busy } } });
  } });
  try {
    const range = { fromDate: monday, throughDate: plus(monday, 13) };
    busy = [{ start: at(monday, "09:00"), end: at(monday, "12:00") }];
    const readable = await r.capacity(range);
    assert.equal(readable.calendar.state, "read");
    assert.equal(readable.dates[0].status, "full");
    assert.equal(rules(readable.dates[0]).calendar_busy, 5);
    assert.equal(readable.dates[1].status, "free");
    assert.equal(readable.next.book, null);
    assert.equal(readable.next.hold.tool, "dial.booking_links.offer_times");

    // The provider answers for the first week and fails for the second.
    down = plus(monday, 9) + "T00:00:00.000Z";
    const partial = await r.capacity(range);
    assert.equal(partial.calendar.state, "partly_read");
    assert.deepEqual(partial.dates.slice(0, 7), readable.dates.slice(0, 7));
    down = new Date(0).toISOString();
    const dark = await r.capacity(range);
    assert.equal(dark.calendar.state, "unreadable");
    for (const date of [...partial.dates.slice(7), ...dark.dates]) {
      assert.equal(date.status, "unknown");
      assert.equal(date.unreadable.source, "calendar");
      assert.equal(date.freeStarts, undefined);
      assert.match(date.meaning, /Do not treat it as free/);
    }
    down = "";
    assert.deepEqual((await r.capacity(range)).dates, readable.dates);
    assert.deepEqual(r.calls, []);
  } finally { await r.close(); }
});

contract(["AGENT-001", "AVAIL-009", "REPORT-001"], "after the week an agent can say which open hours nobody took and where its own bookings came from", async () => {
  const r = await capacityFixture();
  try {
    const past = plus(monday, -28), closed = plus(past, 6), week = { fromDate: past, throughDate: closed };
    const empty = await r.capacity(week);
    assert.deepEqual(empty.dates.map(date => date.status), [...Array(6).fill("past"), "not_offered"]);
    const unused = date => starts({ freeStarts: date.unusedStarts });
    assert.deepEqual(unused(empty.dates[0]), [["09:00", "11:00", 5]]);
    assert.deepEqual([empty.dates[0].unusedBookings, empty.dates[0].moreBookings, empty.dates[0].freeStarts, empty.dates[0].excluded], [2, 0, [], []]);
    assert.deepEqual([empty.dates[6].unusedStarts, empty.dates[6].unusedBookings], [[], 0]);
    const ahead = await r.capacity({ fromDate: monday });
    assert.deepEqual([ahead.dates[0].status, ahead.dates[0].unusedStarts, ahead.dates[0].unusedBookings], ["free", [], 0]);

    // The caller rang up after a webinar. An unknown tag is refused, never dropped.
    const attribution = { utm_source: "webinar", utm_campaign: "Launch" }, caller = person("Caller");
    const args = write({ eventTypeId: r.event.id, startAt: at(monday, "10:30"), inviteeTimezone: "America/New_York", answers: {}, ...caller, attribution });
    assert.equal(errorCode(await r.call("bookings.create", { ...args, attribution: { channel: "phone" } }, "dial:book")), "invalid_arguments");
    const { id, occurrence } = await r.ok("bookings.create", args, "dial:book");
    assert.equal((await r.ok("bookings.create", args, "dial:book")).id, id);
    assert.deepEqual((await r.ok("bookings.read", { id }, "dial:read")).attribution, attribution);

    // Age only the synthetic occurrence, then mark it through the real end-time gate.
    const [start, end, from, until] = ["10:30", "11:30", "10:15", "11:45"].map(time => at(past, time));
    await r.db.prepare("UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=?,host_date=? WHERE id=?")
      .bind(start, end, from, until, past, occurrence.id).run();
    await r.ok("bookings.attendance", write({ id, occurrenceId: occurrence.id, status: "attended", previousMarkedAt: null }), "dial:attendance");
    const kept = await r.ok("reports.drill_through", { ...week, tile: "attendance", bucket: "attended" }, "dial:read");
    assert.deepEqual(kept.bookings.map(booking => [booking.id, booking.attribution]), [[id, attribution]]);
    const [worked] = (await r.capacity(week)).dates;
    assert.equal(worked.status, "past");
    assert.deepEqual(unused(worked), [["09:00", "09:00", 1]]);
    assert.equal(worked.unusedBookings, 1);
    assert.deepEqual(worked.committed, { bookings: 1, minutes: 60, heldTimes: 0 });
    assert.deepEqual(rules(worked), { dial_booking: 4, buffer: 1 });
  } finally { await r.close(); }
});

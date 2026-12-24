import assert from "node:assert/strict";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { at, capacityFixture, monday, plus, visit, write, zone } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";

const client = name => ({ name, email: `${name.toLowerCase()}@example.invalid` });

// The event is offered 09:00 to 12:00 on weekdays. Every agreed time below is outside that, as agreed times are.
contract(["BOOK-012", "REQUEST-003", "EVENT-006"], "a host books an agreed time on an event open for requests only, from the desk and through an agent", async () => {
  const busy = { start: at(monday, "16:00"), end: at(monday, "17:00") };
  let reachable = true;
  const r = await capacityFixture({
    calendar: ({ items, timeMin, timeMax }) => reachable
      ? Date.parse(timeMin) < Date.parse(busy.end) && Date.parse(timeMax) > Date.parse(busy.start) ? Response.json({ timeMin, timeMax, calendars: Object.fromEntries(items.map(({ id }) => [id, { busy: [busy] }])) }) : undefined
      : Response.json({ error: { code: 503 } }, { status: 503 }),
  });
  const refused = answer => { assert.ok(errorCode(answer), "the call was not refused"); return answer.result?.structuredContent ?? answer.result ?? answer; };
  try {
    const event = await r.owner("event-types", { ...eventInput("talk"), ...visit, alternativeRequestsEnabled: true });
    await r.owner(`event-types/${event.id}/open-requests`, {});
    const headers = { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.90" };
    const visitor = async (path, body) => r.request(`${r.origin}/api/public/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const ask = async ({ name, email }, date) => {
      const body = { inviteeName: name, inviteeEmail: email, inviteeTimezone: zone, note: "Afternoons suit me.", windows: [{ date, startMinute: 780, endMinute: 1080 }] };
      const review = await (await visitor(`events/${profile.handle}/talk/request/review`, body)).json();
      assert.equal((await visitor(`events/${profile.handle}/talk/request?nonce=${encodeURIComponent(review.nonce)}`, body)).status, 201);
      return (await r.owner("availability-requests?state=submitted")).find(row => row.inviteeEmail === email).id;
    };
    const desk = async (startAt, person, more = {}) => {
      const response = await r.api("/api/app/bookings", { method: "POST", body: JSON.stringify({ eventTypeId: event.id, startAt, inviteeTimezone: zone, answers: {}, ...person, ...more }) });
      return { status: response.status, body: await response.json() };
    };
    const agent = (startAt, person, more = {}) => r.call("bookings.create", write({ eventTypeId: event.id, startAt, inviteeTimezone: zone, answers: {}, ...person, ...more }), "dial:book");
    const state = async id => (await r.owner(`availability-requests/${id}`)).state;

    // The calendar is asked first. A busy hour refuses, and a calendar that does not answer is named as the reason.
    const ada = client("Ada"), asked = await ask(ada, monday);
    const taken = await desk(at(monday, "16:30"), ada, { requestId: asked });
    assert.deepEqual([taken.status, taken.body.error.message, taken.body.error.details], [409, "That time is unavailable: overlaps conflict-calendar busy time.", ["calendar_busy"]]);
    reachable = false;
    const silent = await desk(at(monday, "14:20"), ada, { requestId: asked });
    assert.deepEqual([silent.status, silent.body.error.message], [503, "Calendar availability is temporarily unavailable."]);
    reachable = true;
    await r.owner("calendar/check", {});
    assert.equal(await state(asked), "submitted");
    const booked = await desk(at(monday, "14:20"), ada, { requestId: asked });
    assert.equal(booked.status, 201, JSON.stringify(booked.body));
    assert.equal(booked.body.occurrence.startAt, at(monday, "14:20"));
    assert.equal(await state(asked), "handled");
    // Without a request the host may have agreed on the telephone. The same time is not given twice.
    assert.equal((await desk(at(monday, "14:20"), client("Bea"))).body.error.code, "slot_unavailable");
    assert.equal((await desk(at(monday, "18:00"), client("Bea"))).status, 201);
    // An agent never writes to the calendar, and offers no link that this event would refuse.
    const written = refused(await agent(at(monday, "19:30"), client("Cleo"), { agreed: true }));
    assert.match(JSON.stringify(written), /calendar_write_required.*Create booking/u);

    // Visitors still find no time, and one chosen before the event was closed to them claims nothing.
    assert.ok((await visitor(`book/${profile.handle}/talk/selection`, { startAt: at(monday, "10:00"), inviteeTimezone: zone })).status >= 400);
    await r.db.prepare("UPDATE calendar_connections SET status='disconnected'").run();
    await r.owner(`event-types/${event.id}/publish`, {});
    const early = { startAt: at(plus(monday, 1), "10:00"), inviteeTimezone: zone }, { nonce } = await (await visitor(`book/${profile.handle}/talk/selection`, early)).json();
    await r.db.prepare("UPDATE event_types SET request_only=1 WHERE id=?").bind(event.id).run();
    assert.ok((await visitor(`book/${profile.handle}/talk/confirm`, { ...early, nonce, answers: {}, ...client("Dee") })).status >= 400);

    // An agent has to say that the time was agreed. It then books, answers the request and moves the visit.
    const tuesday = plus(monday, 1), eli = client("Eli"), wanted = await ask(eli, tuesday);
    assert.match(JSON.stringify(refused(await agent(at(tuesday, "15:10"), eli))), /event_unavailable.*agreed/u);
    assert.match(JSON.stringify(refused(await agent(at(tuesday, "15:10"), client("Fay"), { requestId: wanted }))), /request_not_eligible/u);
    const made = (await agent(at(tuesday, "15:10"), eli, { requestId: wanted })).result.structuredContent;
    assert.deepEqual([made.occurrence.startAt, made.reply.canMove, /link to cancel/u.test(made.notices.next)], [at(tuesday, "15:10"), false, true]);
    assert.equal(await state(wanted), "handled");
    const moved = await r.ok("bookings.reschedule", write({ id: made.id, occurrenceId: made.occurrence.id, startAt: at(tuesday, "17:05"), inviteeTimezone: zone, agreed: true }), "dial:reschedule");
    assert.equal(moved.occurrence.startAt, at(tuesday, "17:05"));
    // The word opens no other event outside its hours.
    const elsewhere = await r.call("bookings.create", write({ eventTypeId: r.event.id, startAt: at(tuesday, "15:10"), inviteeTimezone: zone, answers: {}, ...client("Gus"), agreed: true }), "dial:book");
    assert.equal(errorCode(elsewhere), "slot_invalid");

    // The client's own link says who agrees a new time, not that a calendar is broken.
    const letters = (await r.db.prepare("SELECT request_id AS request, payload_json AS payload FROM delivery_outbox WHERE kind='mail_send' AND payload_json LIKE ? ORDER BY created_at, id").bind(`%"to":"${eli.email}"%`).all()).results;
    assert.deepEqual(letters.map(({ request }) => request), [wanted, null, null], "the acknowledgement, the booking and the move");
    const token = letters[1].payload.match(/\/manage\/([A-Za-z0-9_-]{43})/u)[1];
    const own = await r.request(`${r.origin}/api/public/manage/${token}/reschedule/availability`, { headers });
    assert.deepEqual([own.status, (await own.json()).error.code], [409, "times_agreed_with_host"]);
    const again = await r.api(`/api/app/bookings/${made.id}/reschedule-request`, { method: "POST", body: JSON.stringify({ releaseTime: false }) });
    assert.deepEqual([again.status, (await again.json()).error.code], [409, "times_agreed_with_host"]);
  } finally { await r.close(); }
});

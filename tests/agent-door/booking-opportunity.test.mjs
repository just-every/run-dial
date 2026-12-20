import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { autonomousPolicy, heldPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract(["REPORT-001", "BOOK-011", "LINK-003"], "machine receipts follow only the exact booking across moves, corrections and restart", async () => {
  const runtime = await reportRuntime();
  const { db, origin, request, api, tool } = runtime;
  const owner = async (path, body, status = 200, method = body ? "POST" : "GET") => {
    const response = await api(path, { method, body: JSON.stringify(body) });
    assert.equal(response.status, status, path);
    if (status !== 204) return response.json();
  };
  const visitor = async (path, input, status, ip = 240) => {
    const response = await request(origin + path, { method: input ? "POST" : "GET",
      headers: { Origin: origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2." + ip },
      body: JSON.stringify(input) });
    if (status) assert.equal(response.status, status);
    else assert.ok(response.ok, "visitor HTTP " + response.status);
    return response.json();
  };
  const read = async (name, args) => {
    const response = await tool(name, args);
    assert.ok(response.result?.structuredContent, name + " " + errorCode(response));
    return response.result.structuredContent;
  };
  try {
    const host = await owner("/api/app/profile", profile, 200, "PATCH");
    const event = await owner("/api/app/event-types", eventInput("sales"), 201);
    await owner(`/api/app/event-types/${event.id}/publish`, {});
    const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    const slot = (hour, offset = 21) => ({ startAt: day(offset) + "T" + hour + ":00:00.000Z", inviteeTimezone: "UTC" });
    const base = `/api/public/book/${profile.handle}/sales`;
    const attribution = { source: "deal-42", utm_campaign: "Launch" };
    const book = async (hour, offset, route = base, tags = attribution) => {
      const visit = (path, body, status) => visitor(route + path, body, status, offset);
      const { nonce } = await visit("/selection", slot(hour, offset));
      const input = { ...slot(hour, offset), nonce, attribution: tags, name: "Synthetic Buyer", email: offset ? `buyer${offset}@example.invalid` : "buyer@example.invalid", answers: {} };
      await visit("/confirm", { ...input, attribution: { ...attribution, opportunityId: "deal-42" } }, 400);
      return visit("/confirm", input);
    };
    const { bookingReference, manageUrl } = await book(12);
    const other = (await book(16)).bookingReference;
    assert.notEqual(bookingReference, other);
    const path = "/api/app/bookings/" + bookingReference;
    const manual = await owner("/api/app/custom-fields", { entity: "booking", label: "Sales opportunity", kind: "text", options: [] }, 201);
    await owner(`/api/app/custom-fields/booking/${other}/${manual.id}`, { value: "west_01/opp_42" }, 200, "PUT");
    assert.deepEqual((await owner("/api/app/bookings/" + other)).opportunityHistory, []);
    const period = { fromDate: day(-2), throughDate: day(1), utm_campaign: "Launch" };
    const drill = "dial.reports.drill_through";
    const rows = async (tile = "created", bucket) => (await read(drill, { ...period, tile, ...(bucket ? { bucket } : {}) })).bookings;
    const report = async () => (await read("dial.reports.scheduling", period)).tiles;
    const before = await rows();
    assert.equal(before.length, 2);
    for (const row of before) {
      assert.deepEqual(row.attribution, attribution);
      assert.equal(row.opportunityAssociation, null);
      assert.equal(row.attendance, null);
    }
    const notices = (await owner(path)).deliveries;
    const initial = await report();
    const grant = { name: "Synthetic source", hostId: host.id, scopes: ["opportunities:link"], expiresAt: new Date(Date.now() + 3600000).toISOString() };
    const apps = "/api/app/oauth-applications";
    await owner(apps, grant, 400);
    await owner("/api/app/api-credentials", grant, 400);
    const register = installation => owner(apps, { ...grant, opportunityInstallationId: installation }, 201);
    const authorize = async ({ application, clientSecret }) => {
      const response = await request(origin + "/api/oauth/token", { method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: application.id, client_secret: clientSecret }).toString() });
      assert.equal(response.status, 200);
      return (await response.json()).access_token;
    };
    const west = await register("west_01"), east = await register("east_02");
    const machine = await authorize(west), foreign = await authorize(east);
    const ordinary = await authorize(await owner(apps, { ...grant, scopes: ["bookings:write"] }, 201));
    const associate = async (token, input, status, key = randomUUID()) => {
      const response = await request(origin + "/api/v1/booking-opportunities", { method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify(input) });
      const body = await response.json();
      assert.equal(response.status, status, body.error?.code);
      return body;
    };
    const link = { bookingReference, installationId: "west_01", opportunityId: "opp_41", supersedes: null };
    const team = await owner("/api/app/teams", { name: "Unrelated team", eventTypeIds: [] }, 201);
    const limited = await authorize(await owner(apps, { ...grant, hostId: undefined, teamId: team.id, opportunityInstallationId: "west_01" }, 201));
    await associate(limited, link, 404);
    await associate(null, link, 401);
    await associate(ordinary, link, 403);
    assert.equal((await request(origin + "/api/v1/bookings/" + bookingReference, { headers: { Authorization: "Bearer " + machine } })).status, 403);
    assert.equal((await request(origin + path)).status, 401);
    await associate(foreign, link, 403);
    await associate(machine, { ...link, applicationId: east.application.id }, 400);
    await associate(machine, { ...link, opportunityId: "https://example.invalid/private" }, 400);
    await associate(machine, { ...link, bookingReference: event.id }, 404);
    const key = randomUUID();
    const first = await associate(machine, link, 201, key);
    assert.deepEqual(await associate(machine, link, 201, key), first);
    await associate(machine, { ...link, opportunityId: "conflict" }, 409, key);
    await associate(machine, link, 409);
    const renewed = await authorize(west);
    assert.deepEqual(await associate(renewed, link, 200, key), first);
    await associate(renewed, { ...link, bookingReference: other }, 409, key);
    const correction = { ...link, opportunityId: "opp_42", supersedes: first.id };
    await associate(machine, { ...correction, supersedes: null }, 409);
    await associate(machine, { ...correction, bookingReference: other }, 409);
    await associate(foreign, { ...correction, installationId: "east_02" }, 409);
    const second = await associate(renewed, correction, 201);
    await associate(machine, { ...correction, opportunityId: "stale" }, 409);
    assert.deepEqual(await associate(machine, link, 201, key), first);
    const detail = await owner(path);
    assert.deepEqual(detail.deliveries, notices);
    assert.deepEqual(detail.opportunityHistory.map(row => [row.id, row.revision, row.opportunityId]), [[first.id, 1, "opp_41"], [second.id, 2, "opp_42"]]);
    const association = { ...second, applicationId: west.application.id, method: "oauth_client_credentials",
      bookingReference, installationId: "west_01", opportunityId: "opp_42" };
    assert.ok(Number.isFinite(Date.parse(association.recordedAt)));
    assert.deepEqual(detail.opportunityHistory[1], association);
    assert.deepEqual(await report(), initial);
    const linked = await rows();
    assert.deepEqual(linked.find(row => row.id === bookingReference).opportunityAssociation, association);
    assert.equal(linked.find(row => row.id === other).opportunityAssociation, null);
    assert.ok(!JSON.stringify(linked).includes("opp_41"));
    const list = "dial.bookings.list";
    const pair = { installationId: "west_01", opportunityId: "opp_42" };
    const readGrant = { ...grant, scopes: ["opportunities:read"], opportunityInstallationId: pair.installationId };
    await owner(apps, { ...readGrant, hostId: undefined }, 400);
    await owner("/api/app/api-credentials", readGrant, 400);
    const reader = await owner(apps, readGrant, 201), readOnly = await authorize(reader);
    const outcomes = async (token, filters = {}, status = 200) => {
      const response = await request(origin + "/api/v1/booking-outcomes", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ ...pair, ...filters }) });
      assert.equal(response.status, status);
      return response.json();
    };
    await outcomes(machine, {}, 403);
    await outcomes(readOnly, { installationId: "east_02" }, 403);
    await outcomes(readOnly, { hostId: host.id }, 400);
    await associate(readOnly, link, 403);
    assert.equal((await outcomes(readOnly, { opportunityId: "opp_41" })).totalCount, 0);
    const narrow = args => tool("dial.bookings.outcomes", args, "dial:outcomes");
    const find = (filters = {}) => read(list, { ...pair, ...filters });
    const exact = await find();
    assert.deepEqual(exact.bookings.map(row => row.id), [bookingReference]);
    assert.deepEqual(exact.bookings[0].opportunityAssociation, association);
    assert.deepEqual((await outcomes(readOnly)).bookings, exact.bookings);
    assert.deepEqual((await narrow(pair)).result.structuredContent.bookings, exact.bookings);
    assert.equal(errorCode(await narrow({ ...pair, hostId: host.id })), "invalid_arguments");
    assert.equal(errorCode(await narrow({ installationId: pair.installationId })), "invalid_arguments");
    assert.equal(errorCode(await tool(list, pair, "dial:outcomes")), "insufficient_scope");
    assert.equal((await find({ offset: 1000001 })).totalCount, 1);
    for (const filters of [{ opportunityId: "opp_41" }, { opportunityId: "OPP_42" }, { installationId: "West_01" }]) {
      assert.equal((await find(filters)).totalCount, 0);
    }
    for (const invalid of [{ opportunityId: "opp_42" }, { installationId: "west_01" }, { ...pair, opportunityId: "opp_42 " }]) {
      assert.equal(errorCode(await tool(list, invalid)), "invalid_arguments");
    }
    const refused = await tool(list, pair, "events:read");
    assert.equal(refused.status, 403);
    assert.equal(refused.result, undefined);
    // Even identical opaque IDs at different installations are distinct.
    const control = { ...link, installationId: "east_02", bookingReference: other, opportunityId: "opp_42" };
    const third = await associate(foreign, control, 201);
    const both = await rows();
    assert.equal(both.find(row => row.id === other).opportunityAssociation.installationId, "east_02");
    assert.deepEqual(both.find(row => row.id === bookingReference).opportunityAssociation, association);
    assert.deepEqual((await find()).bookings, exact.bookings);
    assert.deepEqual((await find({ installationId: "east_02" })).bookings.map(row => row.id), [other]);
    const unlink = { ...control, opportunityId: null, supersedes: third.id };
    await associate(foreign, unlink, 201);
    assert.equal((await rows()).find(row => row.id === other).opportunityAssociation, null);
    assert.equal((await find({ installationId: "east_02" })).totalCount, 0);
    assert.equal((await narrow({ id: other })).result.structuredContent.bookings[0].opportunityAssociation, null);
    const manage = "/api/public" + new URL(manageUrl).pathname;
    const selection = await visitor(manage + "/reschedule/selection", slot(14));
    const moved = await visitor(manage + "/reschedule", { ...slot(14), nonce: selection.nonce });
    for (const surface of [moved, await visitor(manage), (await owner(path)).deliveries]) {
      assert.ok(!/opp_4|west_01|opportunityAssociation|opportunityHistory/.test(JSON.stringify(surface)));
    }
    const changed = (await rows("rescheduled"))[0];
    assert.notEqual(changed.occurrence.id, detail.occurrence.id);
    assert.equal(changed.occurrence.startAt, slot(14).startAt);
    assert.deepEqual(changed.opportunityAssociation, association);
    const [rescheduled] = (await find()).bookings;
    assert.equal(rescheduled.occurrence.id, changed.occurrence.id);
    assert.equal(rescheduled.occurrence.startAt, slot(14).startAt);
    assert.equal(rescheduled.attendance, null);
    const mark = (status, expected) => owner(path + "/attendance", { status, note: "Host testimony" }, expected);
    await mark("attended", 409);
    // Age only the synthetic current occurrence. Both judgments use the real end-time gate.
    const start = day(-1) + "T14:00:00.000Z", end = day(-1) + "T14:30:00.000Z";
    await db.prepare(`UPDATE booking_occurrences SET start_at=?,end_at=?,occupied_start_at=?,occupied_end_at=?,host_date=?
      WHERE id=? AND booking_id=? AND is_current=1`).bind(start, end, start, end, day(-1), changed.occurrence.id, bookingReference).run();
    await mark("no_show");
    const [missed] = await rows("attendance", "no_show");
    assert.equal(missed.attendance.status, "no_show");
    assert.deepEqual(missed.opportunityAssociation, association);
    assert.equal((await find()).bookings[0].attendance.status, "no_show");
    await mark("attended");

    // Different dates and campaigns, including a visitor who supplied both IDs as text.
    const tags = { source: "opp_42", utm_campaign: "west_01" };
    const transferred = await owner("/api/app/event-types", eventInput("separate"), 201);
    await owner(`/api/app/event-types/${transferred.id}/publish`, {});
    const hidden = await book(10, 7, base.replace("/sales", "/separate"), tags);
    const cancelled = await book(11, 12, base, tags);
    const upcoming = await book(13, 32, base, tags);
    const lookalike = await book(15, 8, base, tags);
    for (const booking of [hidden, cancelled, upcoming]) {
      await associate(machine, { ...pair, bookingReference: booking.bookingReference, supersedes: null }, 201);
    }
    await visitor("/api/public" + new URL(cancelled.manageUrl).pathname + "/cancel", { reason: "Plans changed" });
    assert.equal((await find()).totalCount, 4);
    // A signed move keeps the visitor's private link and choices. A transfer cuts off even replay.
    const visitorPath = "/api/public" + new URL(hidden.manageUrl).pathname;
    const prior = await visitor(visitorPath);
    const [current] = (await narrow({ id: hidden.bookingReference })).result.structuredContent.bookings;
    const moveArgs = { id: current.id, occurrenceId: current.occurrence.id, ...slot(11, 7), idempotency_key: randomUUID() };
    const move = () => tool("dial.bookings.reschedule", moveArgs, "dial:reschedule");
    assert.equal((await move()).result.structuredContent.state, "rescheduled");
    const updated = await visitor(visitorPath);
    assert.equal(updated.occurrence.startAt, slot(11, 7).startAt);
    for (const field of ["bookingReference", "inviteeTimezone", "event", "location", "guests"]) assert.deepEqual(updated[field], prior[field]);
    await runtime.adopt(heldPolicy());
    const approvedRead = await narrow(pair);
    assert.equal(approvedRead.decision.disposition, "approval");
    assert.equal((await runtime.decide(approvedRead)).body.approval.state, "executed");
    // Seed a separate active person without sending an invitation. Transfer via the owner door.
    const operatorId = randomUUID();
    await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES (?, 'separate@example.invalid', 'Separate Host', 'member', 'active', ?)`).bind(operatorId, Date.now()).run();
    const separate = await owner("/api/app/api-hosts", { operatorId }, 201);
    await owner(`/api/app/api-hosts/${separate.id}/events`, { eventTypeId: transferred.id, transferBookings: true });
    const resumed = await tool("dial.bookings.outcomes", pair, "dial:outcomes", approvedRead.result.requestState);
    assert.equal(resumed.result.structuredContent.totalCount, 3);
    await runtime.adopt(autonomousPolicy());
    assert.equal(errorCode(await move()), "not_found");
    assert.ok(!(await read("dial.event.list", {})).some(row => row.id === transferred.id));
    assert.ok(!(await read("dial.availability.get_hours", {})).events.some(row => row.id === transferred.id));
    assert.equal(errorCode(await tool("dial.availability.get_limits", { scope: transferred.id })), "not_found");
    assert.equal((await find({ eventTypeId: transferred.id })).totalCount, 0);
    const otherReader = await authorize(await owner(apps, { ...readGrant, hostId: separate.id }, 201));
    const onlyOther = (await outcomes(otherReader)).bookings;
    assert.deepEqual(onlyOther.map(row => row.id), [hidden.bookingReference]);
    const id = hidden.bookingReference, occurrenceId = onlyOther[0].occurrence.id;
    assert.equal(errorCode(await narrow({ id })), "not_found");
    assert.equal(errorCode(await tool("dial.bookings.read", { id })), "not_found");
    assert.equal(errorCode(await tool("dial.custom_fields.read", { entity: "booking", id })), "not_found");
    const email = "buyer7@example.invalid";
    assert.ok(!(await read("dial.clients.list", {})).clients.some(row => row.email === email));
    assert.equal(errorCode(await tool("dial.clients.history", { email })), "client_not_found");
    assert.equal((await read(list, { eventTypeId: transferred.id })).totalCount, 0);
    assert.equal((await read(drill, { fromDate: day(-500), throughDate: day(1), eventTypeId: transferred.id, tile: "created" })).totalCount, 0);
    assert.equal(errorCode(await tool("dial.availability.slots", { eventTypeId: transferred.id }, "dial:availability")), "not_found");
    assert.equal(errorCode(await tool("dial.bookings.cancel", { id, occurrenceId, idempotency_key: randomUUID() }, "dial:cancel")), "not_found");
    assert.equal((await outcomes(otherReader)).bookings[0].state, "rescheduled");
    const deny = { ...autonomousPolicy(), rules: [{ id: "private", class: "sensitive", do: "blocked" }] };
    await runtime.adopt(deny);
    assert.equal(errorCode(await narrow(pair)), "policy_blocked");
    await runtime.adopt(autonomousPolicy());
    await owner(apps + "/" + west.application.id + "/revoke", {}, 204);
    await associate(renewed, { ...correction, supersedes: second.id, opportunityId: null }, 401);
    await runtime.restart();
    const pages = [];
    for (let offset = 0; offset <= 3; offset++) {
      const page = await find({ limit: 1, offset });
      assert.deepEqual([page.totalCount, page.limit, page.offset, page.bookings.length], [3, 1, offset, offset < 3 ? 1 : 0]);
      pages.push(...page.bookings);
    }
    assert.deepEqual(pages.map(row => row.id), [bookingReference, cancelled.bookingReference, upcoming.bookingReference]);
    assert.deepEqual((await find()).bookings, pages);
    assert.deepEqual((await narrow(pair)).result.structuredContent.bookings, pages);
    assert.deepEqual((await outcomes(readOnly)).bookings, pages);
    await owner(apps + "/" + reader.application.id + "/revoke", {}, 204);
    await outcomes(readOnly, {}, 401);
    assert.deepEqual(pages[0].opportunityAssociation, association);
    assert.deepEqual(pages[0].occurrence, { id: changed.occurrence.id, startAt: start, endAt: end });
    assert.equal(pages[0].attendance.status, "attended");
    assert.equal(pages[1].state, "cancelled");
    assert.equal(pages[1].attendance, null);
    assert.equal(pages[2].occurrence.startAt, slot(13, 32).startAt);
    for (const row of pages) {
      assert.equal(row.opportunityAssociation.bookingReference, row.id);
      assert.equal(row.opportunityAssociation.applicationId, west.application.id);
    }
    assert.ok(!JSON.stringify(pages).includes(lookalike.bookingReference));
    assert.deepEqual((await find({ attendance: "attended" })).bookings, [pages[0]]);
    assert.equal((await find({ installationId: "east_02" })).totalCount, 0);
    console.log(JSON.stringify({ list, pair, pages: pages.map(row => [row.id, row.state, row.occurrence.startAt, row.attendance?.status]) }));
    const [held] = await rows("attendance", "attended");
    assert.equal(held.id, bookingReference);
    assert.equal(held.occurrence.id, changed.occurrence.id);
    assert.equal(held.attendance.status, "attended");
    assert.deepEqual(held.opportunityAssociation, association);
    assert.deepEqual(held.attribution, attribution);
    assert.deepEqual(await rows("attendance", "no_show"), []);
    assert.deepEqual((await owner(path)).opportunityHistory, detail.opportunityHistory);
    const tiles = await report();
    const count = name => tiles.find(tile => tile.key === name).count;
    assert.deepEqual(["created", "source", "rescheduled", "attendance"].map(count), [2, 2, 1, 1]);
    const attendance = tiles.find(tile => tile.key === "attendance");
    assert.deepEqual(Object.fromEntries(attendance.figures.map(f => [f.key, f.value])),
      { attended: 1, no_show: 0, unmarked: 0, attendance_rate: 100, no_show_rate: 0 });
    const args = { ...period, tile: "attendance", bucket: "attended" };
    const denied = await tool(drill, args, "events:read");
    assert.equal(denied.status, 403);
    assert.equal(denied.result, undefined);
    assert.equal(errorCode(await tool(drill, { ...args, opportunityId: "opp_42" })), "invalid_arguments");
    console.log(JSON.stringify({ args, bookingReference, occurrence: held.occurrence.id, association, before: missed.attendance.status, after: held.attendance.status }));
    await owner("/api/app/bookings/" + other, undefined, 202, "DELETE");
    const afterRestart = await runtime.readDatabase();
    assert.equal(await afterRestart.prepare("SELECT count(*) AS n FROM booking_opportunities WHERE booking_id=?").bind(other).first("n"), 0);
    assert.equal(await afterRestart.prepare("SELECT count(*) AS n FROM anonymized_audit WHERE actor_type='machine' AND action IN ('opportunity_linked','opportunity_unlinked')").first("n"), 2);
    assert.deepEqual((await owner(path)).opportunityHistory, detail.opportunityHistory);
    assert.equal(runtime.calls.length, 0);
  } finally {
    await runtime.close();
  }
});

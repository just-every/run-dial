import assert from "node:assert/strict";
import { reportRuntime } from "./report-runtime.mjs";
import { bookingJourney } from "./booking-journey.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportStatements } from "../review/report-month.ts";
import { contract } from "../contract.mjs";

contract(["REPORT-001", "BOOK-011"], "campaign attendance follows the current occurrence and corrected host mark across restart", async () => {
  const runtime = await reportRuntime();
  const data = async (path, body, expected = 200, method = body ? "POST" : "GET") => {
    const response = await runtime.api(path, { method, body: JSON.stringify(body) });
    assert.equal(response.status, expected, path);
    return response.json();
  };
  try {
    await data("/api/app/profile", { ...profile, timezone: "America/New_York" }, 200, "PATCH");
    const intro = await data("/api/app/event-types", eventInput("intro"), 201);
    const deep = await data("/api/app/event-types", eventInput("deep"), 201);
    // Use a month whose first day has ended. At 01:00 UTC on the first it's still last month in New York.
    const anchor = new Date(Date.now() - 2 * 86400000);
    const at = (day, hour, month = 0) => new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + month, day, hour)).toISOString();
    const current = { fromDate: at(1, 0).slice(0, 10), throughDate: at(0, 0, 1).slice(0, 10) };
    const period = { fromDate: at(-2, 0).slice(0, 10), throughDate: at(1, 0, 2).slice(0, 10) };
    const campaign = { utm_campaign: "Launch_%" };
    const seed = { event: "intro", state: "confirmed", created: at(-2, 12), minutes: 30, attribution: campaign };
    const operatorId = (await data("/api/app/operators")).currentOperatorId;
    const statements = reportStatements(runtime.db, { operatorId, events: { intro, deep } }, [
      { ...seed, name: "Ada", first: at(1, 1), current: at(1, 15), state: "rescheduled", moves: [at(-1, 12)] },
      { ...seed, name: "Bea", first: at(1, 16), event: "deep" },
      { ...seed, name: "Cy", first: at(1, 17) },
      { ...seed, name: "Dee", first: at(1, 15, 2) },
      { ...seed, name: "Eli", first: at(1, 18), attribution: { utm_campaign: "Launch_X", utm_source: campaign.utm_campaign } },
    ]);
    for (const statement of statements) await statement.run();
    const ids = Object.fromEntries((await data("/api/app/bookings")).map(row => [row.inviteeName, row.id]));
    const mark = (name, status, expected = 200) => data(`/api/app/bookings/${ids[name]}/attendance`, { status, note: "Host check" }, expected);
    await mark("Ada", "no_show");
    await mark("Bea", "attended");
    await mark("Cy", "no_show");
    await mark("Eli", "attended");
    assert.equal((await mark("Dee", "attended", 409)).error.code, "booking_not_ended");
    const report = async filters => (await data(`/api/app/reports/scheduling?${new URLSearchParams(filters)}`)).tiles;
    const attendance = async () => (await report({ ...current, ...campaign })).find(tile => tile.key === "attendance");
    const figures = tile => Object.fromEntries(tile.figures.map(f => [f.key, f.value]));
    const filters = { ...current, ...campaign };
    const scoped = async (name, args) => {
      const response = await runtime.tool(name, args);
      assert.ok(response.result?.structuredContent, name + " " + errorCode(response));
      return response.result.structuredContent;
    };
    const privateFilter = await scoped("dial.reports.scheduling", { ...current, utm_campaign: "https://example.invalid/manage/private" });
    assert.equal(privateFilter.utm_campaign, "[link omitted]");
    assert.ok(privateFilter.tiles.every(tile => tile.count === 0));
    const heldArgs = { ...filters, tile: "attendance", bucket: "attended" };
    const heldNames = async () => (await scoped("dial.reports.drill_through", heldArgs)).bookings.map(b => b.inviteeName).sort();
    const outcomes = async () => figures((await scoped("dial.reports.scheduling", filters)).tiles.find(t => t.key === "attendance"));
    assert.deepEqual([await outcomes(), await heldNames()], [{ attended: 1, no_show: 2, unmarked: 0, attendance_rate: 33.3, no_show_rate: 66.7 }, ["Bea"]]);
    assert.equal(figures(await attendance()).no_show, 2);
    const detail = () => data(`/api/app/bookings/${ids.Ada}`);
    const before = await detail();
    assert.equal(before.attendance.status, "no_show");
    const corrected = await mark("Ada", "attended");
    assert.equal(corrected.state, "rescheduled");
    assert.equal(corrected.history.filter(entry => entry.action === "attendance_marked").length, 2);

    await runtime.restart();
    const after = await detail();
    assert.equal(after.attendance.status, "attended");
    assert.equal(after.attendance.note, "Host check");
    assert.deepEqual(after.deliveries, before.deliveries);
    assert.equal(after.attendance.operatorId, operatorId);
    assert.equal(after.history.filter(entry => entry.action === "attendance_marked").length, 2);
    assert.deepEqual(await heldNames(), ["Ada", "Bea"]);
    for (const [name, args] of [["dial.reports.scheduling", filters], ["dial.reports.drill_through", heldArgs]]) {
      const denied = await runtime.tool(name, args, "events:read");
      assert.equal(denied.status, 403);
      assert.equal(errorCode(denied), "insufficient_scope");
      assert.equal(denied.result, undefined);
      for (const utm_campaign of ["  ", "x".repeat(501)]) {
        assert.equal(errorCode(await runtime.tool(name, { ...args, utm_campaign })), "invalid_arguments");
      }
    }
    const drill = async (report, bucket, dates = period, extra = {}) => {
      const query = { report, periodFrom: dates.fromDate, periodThrough: dates.throughDate, ...campaign, ...(bucket ? { bucket } : {}), ...extra };
      return (await data(`/api/app/bookings?${new URLSearchParams(query)}`)).map(row => row.inviteeName).sort();
    };
    const created = ["Ada", "Bea", "Cy", "Dee"];
    assert.deepEqual(await drill("created"), created);
    assert.deepEqual(await drill("source", `utm_campaign:${campaign.utm_campaign}`), created);
    assert.deepEqual(await drill("attendance"), ["Ada", "Bea", "Cy"]);
    assert.deepEqual(await drill("attendance", "attended", current), ["Ada", "Bea"]);
    assert.deepEqual(await drill("attendance", "no_show"), ["Cy"]);
    assert.deepEqual(await drill("attendance", "unmarked"), []);
    assert.deepEqual(await drill("attendance", "attended", current, { eventTypeId: intro.id }), ["Ada"]);
    assert.deepEqual(await drill("attendance", undefined, { ...period, throughDate: at(0, 0).slice(0, 10) }), []);
    const tiles = await report({ ...period, ...campaign });
    assert.equal(tiles.find(tile => tile.key === "created").count, 4);
    assert.equal((await report(period)).find(tile => tile.key === "created").count, 5);
    const held = await attendance();
    assert.equal(held.count, 3);
    assert.deepEqual(figures(held), { attended: 2, no_show: 1, unmarked: 0, attendance_rate: 66.7, no_show_rate: 33.3 });
    assert.equal((await data(`/api/app/bookings/${ids.Dee}`)).attendance, null);
    assert.ok((await report({ ...period, utm_campaign: "launch_%" })).every(tile => tile.count === 0));
    assert.equal((await runtime.api("/api/app/reports/scheduling?utm_campaign=%20")).status, 400);
    assert.equal((await runtime.api("/api/app/bookings?utm_campaign=Launch")).status, 400);
    assert.deepEqual(await outcomes(), figures(held));
    await bookingJourney(runtime);
    assert.equal(runtime.calls.length, 0);
  } finally {
    await runtime.close();
  }
});

import assert from "node:assert/strict";
import { reportRuntime } from "./agent-door/report-runtime.mjs";
import { bookingJourney } from "./agent-door/booking-journey.mjs";
import { errorCode } from "../modules/agent-door/conformance/protocol.mjs";
import { eventInput, profile } from "./agent-door/native-owner.mjs";
import { reportStatements } from "./review/report-month.ts";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";

// REPORT-001 on a seeded month (tests/review/report-month.ts): March 2026 for a host in America/New_York, whose clocks
// moved forward on 8 March. Every number below is a hand count of that fixture, written here and not computed by the product.
contract("REPORT-001", "each scheduling tile matches a hand count of a seeded month and its drill-through lists exactly the counted bookings", async () => {
  const runtime = await bookingRuntime();
  try {
    const setup = await runtime.data("/__fixtures/setup", {});
    const profile = await runtime.data("/api/app/profile");
    await runtime.data("/api/app/profile", { handle: profile.handle, name: profile.name, title: profile.title, biography: profile.biography, timezone: "America/New_York", focusAreas: profile.focusAreas.map(({ label }) => ({ label })), socialProof: profile.socialProof.map(({ quote, attribution }) => ({ quote, attribution })) }, 200, "PATCH");
    const intro = await runtime.data(`/api/app/event-types/${setup.eventId}`);
    const deep = await runtime.data("/api/app/event-types", { slug: "deep-dive", title: "Deep dive", description: "A long working session.", durationMinutes: 60, color: "#176b5a", locationType: "fixed_link", locationLabel: "Video room", locationValue: "https://meet.example.test/room", listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 60, minimumNoticeMinutes: 0, bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [], availability: [] }, 201);
    const operator = (await runtime.db.prepare("SELECT id FROM operators LIMIT 1").first()).id;
    await runtime.data("/__fixtures/report-month", { operatorId: operator, events: { intro: { id: intro.id, slug: intro.slug, title: intro.title }, deep: { id: deep.id, slug: deep.slug, title: deep.title } } });

    const period = { fromDate: "2026-03-01", throughDate: "2026-03-31" };
    const report = async (extra = {}) => runtime.data(`/api/app/reports/scheduling?${new URLSearchParams({ ...period, ...extra })}`);
    const tiles = async extra => Object.fromEntries((await report(extra)).tiles.map(tile => [tile.key, tile]));
    const figures = tile => Object.fromEntries(tile.figures.map(figure => [figure.key, figure.value]));
    const rows = (tile, group) => Object.fromEntries(tile.groups.find(entry => entry.title === group).rows.map(row => [row.label, row.count]));
    const march = await tiles();

    assert.equal((await report()).period.timezone, "America/New_York");
    // Bookings created: 19 created in March (Kim and Lou were created in February); Max was imported and counts by its source creation time.
    assert.deepEqual([march.created.count, march.created.imported], [19, 1]);
    // Rescheduled: Eli and Tom moved inside March (Tom twice, three moves in all); Uma moved in April.
    assert.deepEqual([march.rescheduled.count, figures(march.rescheduled).reschedules], [2, 3]);
    // Canceled in March: Dee, Nia, Oz and Pam; Quin canceled on 2 April.
    assert.equal(march.cancelled.count, 4);
    assert.deepEqual(rows(march.cancelled, "Reasons"), { "Plans changed": 2, "Found another provider": 1, "No reason given": 1 });
    // Attendance: 13 bookings started in March and were not canceled. Attended 6, no-show 2, not marked 5; rates over the 8 marked.
    assert.deepEqual([march.attendance.count, march.attendance.imported], [13, 1]);
    assert.deepEqual(figures(march.attendance), { attended: 6, no_show: 2, unmarked: 5, attendance_rate: 75, no_show_rate: 25 });
    // Lead time of the 19 created in March: hours 12, 20.5, 24, 28, 29, 35.5, 48, 48, 68, 126, 168, 168, 170, 340, 474.5, 497.5, 497.5, 504, 508 (sum 3766.5, median the tenth, 126).
    assert.equal(march.lead_time.count, 19);
    assert.deepEqual(figures(march.lead_time), { average_hours: 198.2, median_hours: 126 });
    assert.deepEqual(rows(march.lead_time, "Lead time"), { "Under 1 day": 2, "1 to under 3 days": 7, "3 to under 7 days": 1, "7 days or more": 9 });
    // Popular days and hours on the New York wall clock. Hal and Ivy start late on 30 and 31 March New York time, which are
    // 31 March and 1 April in UTC; Fay at 07:30 UTC is 03:30 after the clocks moved, where a fixed -5 offset would say 02:30.
    assert.equal(march.popular_days.count, 13);
    assert.deepEqual(rows(march.popular_days, "Weekday"), { Monday: 2, Tuesday: 4, Wednesday: 2, Thursday: 1, Friday: 1, Sunday: 3 });
    assert.deepEqual(rows(march.popular_hours, "Starting hour"), { "00:00": 1, "01:00": 1, "03:00": 1, "10:00": 2, "11:00": 4, "12:00": 2, "23:00": 2 });
    // UTM and source values (LINK-003) of the 19 created in March; ten arrived with none.
    assert.deepEqual(rows(march.source, "UTM source"), { newsletter: 4, partner: 3 });
    assert.deepEqual(rows(march.source, "UTM medium"), { email: 2 });
    assert.deepEqual(rows(march.source, "UTM campaign"), { spring: 1 });
    assert.deepEqual(rows(march.source, "Source"), { homepage: 4 });
    assert.equal(figures(march.source).untagged, 10);
    // Chosen duration (EVENT-011): three 60-minute bookings (Eli, Ivy, Rae) and sixteen of 30 minutes.
    assert.deepEqual(rows(march.duration, "Length"), { "30 minutes": 16, "60 minutes": 3 });
    // Money settled in March: revenue is Rae's $90.00 deposit and $30.00 balance and Sue's $50.00; fees are Sue's $25.00
    // no-show fee (Bea's failed charge is not money); refunds are Rae's $20.00 (her $10.00 refund on 2 April is outside).
    assert.equal(march.revenue.count, 2);
    assert.deepEqual(figures(march.revenue), { revenue: 17000, fees: 2500, refunds: 2000, net: 17500 });
    for (const tile of Object.values(march)) assert.ok(tile.definition.length > 40, `${tile.key} states its definition`);

    // One event type: the 60-minute Deep dive has Eli, Ivy and Rae.
    const only = await tiles({ eventTypeId: deep.id });
    assert.deepEqual([only.created.count, only.rescheduled.count, only.cancelled.count, only.attendance.count, figures(only.attendance).attendance_rate, figures(only.revenue).revenue, figures(only.revenue).refunds], [3, 1, 0, 3, 100, 12000, 2000]);

    // Drill-through: the bookings list opens on exactly the counted bookings.
    const names = async query => {
      const response = await runtime.api(`/api/app/bookings?${new URLSearchParams({ ...query, limit: "100" })}`);
      assert.equal(response.status, 200);
      const list = await response.json();
      assert.equal(Number(response.headers.get("X-Total-Count")), list.length);
      return list.map(booking => booking.inviteeName).sort();
    };
    const drill = (report, bucket, extra = {}) => names({ report, periodFrom: period.fromDate, periodThrough: period.throughDate, ...(bucket ? { bucket } : {}), ...extra });
    assert.deepEqual(await drill("created"), ["Ada", "Bea", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo", "Max", "Nia", "Oz", "Pam", "Quin", "Rae", "Sue", "Tom", "Uma"]);
    assert.deepEqual(await drill("rescheduled"), ["Eli", "Tom"]);
    assert.deepEqual(await drill("cancelled"), ["Dee", "Nia", "Oz", "Pam"]);
    assert.deepEqual(await drill("cancelled", "reason:Plans changed"), ["Dee", "Nia"]);
    assert.deepEqual(await drill("cancelled", "reason:"), ["Pam"]);
    assert.deepEqual(await drill("attendance", "no_show"), ["Bea", "Sue"]);
    assert.deepEqual(await drill("attendance", "unmarked"), ["Eli", "Hal", "Ivy", "Max", "Tom"]);
    assert.deepEqual(await drill("lead_time", "lead:lt1d"), ["Dee", "Gus"]);
    assert.deepEqual(await drill("popular_days", "weekday:2"), ["Bea", "Cy", "Ivy", "Rae"]);
    assert.deepEqual(await drill("popular_days", "weekday:0"), ["Fay", "Gus", "Kim"]);
    assert.deepEqual(await drill("popular_hours", "hour:3"), ["Fay"]);
    assert.deepEqual(await drill("popular_hours", "hour:23"), ["Hal", "Ivy"]);
    assert.deepEqual(await drill("source", "utm_source:newsletter"), ["Ada", "Bea", "Gus", "Rae"]);
    assert.deepEqual(await drill("source", "source:homepage"), ["Ada", "Cy", "Fay", "Nia"]);
    assert.deepEqual(await drill("source", "untagged"), ["Dee", "Hal", "Ivy", "Jo", "Max", "Pam", "Quin", "Sue", "Tom", "Uma"]);
    assert.deepEqual(await drill("duration", "duration:60"), ["Eli", "Ivy", "Rae"]);
    assert.deepEqual(await drill("revenue"), ["Rae", "Sue"]);
    assert.deepEqual(await drill("revenue", "money:revenue"), ["Rae", "Sue"]);
    assert.deepEqual(await drill("revenue", "money:fees"), ["Sue"]);
    assert.deepEqual(await drill("revenue", "money:refunds"), ["Rae"]);
    assert.deepEqual(await drill("created", undefined, { eventTypeId: deep.id }), ["Eli", "Ivy", "Rae"]);
    assert.equal((await drill("popular_days", "weekday:6")).length, 0, "a bucket nothing counts lists no booking");

    // A period with no booking reports zero everywhere; a bad period or an anonymous call is refused.
    const quiet = await tiles({ fromDate: "2025-01-01", throughDate: "2025-01-31" });
    assert.ok(Object.values(quiet).every(tile => tile.count === 0));
    assert.equal((await runtime.api(`/api/app/reports/scheduling?fromDate=2026-03-31&throughDate=2026-03-01`)).status, 400);
    assert.equal((await runtime.api(`/api/app/reports/scheduling?${new URLSearchParams(period)}`, { headers: { cookie: "" } })).status, 401);
    assert.equal((await runtime.api(`/api/app/bookings?report=created`)).status, 400, "a drill-through names its period");
  } finally {
    await runtime.close();
  }
});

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

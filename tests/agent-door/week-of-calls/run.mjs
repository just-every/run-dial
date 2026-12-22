// Runs the week in story.mjs through the built Worker as an agent would, and checks the Friday answer against the
// story. Linux with a C compiler, after `rer build`:
//   node tests/agent-door/week-of-calls/run.mjs [trace.jsonl]
// The clock really moves: Dial, its database and this script all read the time that `clock` sets.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { errorCode } from "../../../modules/agent-door/conformance/protocol.mjs";
import { calendarFixtureSecret, connectCalendar } from "../native-calendar.mjs";
import providerEdge from "../provider-edge.mjs";
import { reportRuntime } from "../report-runtime.mjs";
import { askedTheAgent, at, callHours, calls, day, eastern, pacific, plans, requests, sellers, tags } from "./story.mjs";

if (!process.env.WEEK_CLOCK) {
  const scratch = mkdtempSync(join(tmpdir(), "week-of-calls-")), clock = join(scratch, "clock"), library = join(scratch, "clock.so");
  writeFileSync(clock, Buffer.alloc(8));
  execFileSync("cc", ["-shared", "-fPIC", "-O2", "-o", library, fileURLToPath(new URL("clock.c", import.meta.url))]);
  const { status } = spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, WEEK_CLOCK: clock, LD_PRELOAD: library } });
  rmSync(scratch, { recursive: true });
  process.exit(status ?? 1);
}

const traceFile = process.argv[2];
if (traceFile) writeFileSync(traceFile, "");
const trace = row => { if (traceFile) appendFileSync(traceFile, JSON.stringify({ at: new Date().toISOString(), ...row }) + "\n"); };
function setClock(instant, happened) {
  const shift = Buffer.alloc(8), file = openSync(process.env.WEEK_CLOCK, "r+");
  shift.writeBigInt64LE(readFileSync(process.env.WEEK_CLOCK).readBigInt64LE() + BigInt(Math.round((Date.parse(instant) - Date.now()) / 1000)));
  writeSync(file, shift);
  closeSync(file);
  console.log(`${instant}  ${happened}`);
  trace({ happened });
}

const scopes = new Map(JSON.parse(readFileSync("agent-surface.json", "utf8")).tools.map(tool => [tool.name, tool.scope]));
const refused = [];
/** One salesperson's installation, with a door for the agent, one for the owner and one for customers. */
async function open(key) {
  const { name, zone, calendar } = sellers[key], secret = randomUUID(), edges = new Map(), outsideEvents = [], mail = [];
  const runtime = await reportRuntime({
    async interceptMail(request) {
      const { personalizations, subject } = await request.json();
      mail.push({ at: new Date().toISOString(), to: personalizations[0].to[0].email, subject });
    },
    ...(calendar ? {
      bindings: { GOOGLE_OAUTH_CLIENT_ID: randomUUID(), GOOGLE_OAUTH_CLIENT_SECRET: secret, CALENDAR_WEBHOOK_SECRET: secret },
      // Google's side: the sign-in refreshes over the week, and other people put events on the calendar.
      outbound(request) {
        const { origin, pathname } = new URL(request.url), fixture = edges.get(origin);
        if (!fixture) return undefined;
        if (pathname.endsWith("/token")) return request.clone().text().then(form => new URLSearchParams(form).get("grant_type") === "refresh_token"
          ? Response.json({ access_token: fixture.accessToken, expires_in: 3600, token_type: "Bearer" }) : providerEdge.fetch(request, { fixture }));
        if (pathname.endsWith("/freeBusy")) return request.json().then(({ items, timeMin, timeMax }) => Response.json({ calendars: {
          [items[0].id]: { busy: outsideEvents.filter(event => event.start < timeMax && event.end > timeMin) } } }));
        return providerEdge.fetch(request, { fixture });
      },
    } : {}),
  });
  runtime.release();
  const agent = async (tool, args = {}) => {
    const full = "dial." + tool, answer = await runtime.privateTool(full, args, scopes.get(full));
    const value = answer.result?.structuredContent, error = value === undefined || answer.result.isError ? errorCode(answer) ?? String(answer.status) : undefined;
    if (error) refused.push(`${key} ${full} ${error}`);
    trace({ desk: key, who: "agent", tool: full, args, ...(error ? { error } : { answer: value }) });
    return { value, error, meta: answer.result?._meta };
  };
  const ok = async (tool, args) => { const { value, error } = await agent(tool, args); assert.ok(!error, `${key} ${tool}: ${error}`); return value; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  const owner = async (path, body, method = body ? "POST" : "GET") => {
    const response = await runtime.api("/api/app/" + path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.ok(response.ok, `owner ${method} ${path} HTTP ${response.status}`);
    trace({ desk: key, who: "owner", method, path, body });
    return response.json();
  };
  let visitors = 0;
  const customer = async (path, body) => {
    const response = await runtime.request(`${runtime.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body),
      headers: { Origin: runtime.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors}` } });
    assert.ok(response.ok, `customer ${path.replace(/manage\/[^/]+/, "manage/…")} HTTP ${response.status}`);
    trace({ desk: key, who: "customer", did: path.split("/").at(-1).split("?")[0], email: body.email });
    return response.json();
  };
  if (calendar) calendarFixtureSecret(secret);
  const connect = () => connectCalendar({ request: runtime.request, origin: runtime.origin, email: runtime.email, cookie: runtime.cookie,
    fixtures: { set: async (origin, fixture) => { edges.set(origin, fixture); } },
    data: (path, body, method) => owner(path.replace("/api/app/", ""), body, method) });
  return { key, name, zone, calendar, runtime, agent, ok, write, owner, customer, connect, outsideEvents, mail };
}

setClock("2027-01-07T14:00:00Z", "Thursday. The agent sets up three booking pages.");
const opened = await Promise.allSettled(Object.keys(sellers).map(open));
const all = opened.filter(item => item.status === "fulfilled").map(item => item.value), desks = Object.fromEntries(all.map(desk => [desk.key, desk]));
const call = Object.fromEntries(calls.map(item => [item.ref, { ...item, desk: item.seller }]));
const details = item => ({ inviteeTimezone: item.zone, name: item.name, email: item.email });
const answers = (desk, item) => ({ [desk.planQuestion]: item.plan });

async function setUp(desk) {
  await desk.write("profile.save", { handle: desk.key, name: desk.name, title: "Account executive, Fernhollow Software",
    biography: "I show small wholesalers how Tallybin keeps their stock counts right.", timezone: desk.zone, focusAreas: [], socialProof: [] });
  if (desk.calendar) await desk.connect(); // The owner signs in to Google.
  const hours = await desk.write("availability.create_schedule", { name: "Call hours", windows: callHours, blockUsHolidays: false, reopenedHolidays: [], timeOff: [] });
  const event = async settings => {
    const { id } = await desk.write("event.create", { color: "#1f6f5c", locationType: "fixed_link", locationLabel: "Video call", locationValue: "https://meet.example.com/" + desk.key,
      listed: true, alternativeRequestsEnabled: true, slotIncrementMinutes: 60, minimumNoticeMinutes: 60, bookingHorizonDays: 30, beforeBufferMinutes: 0,
      hostDayBookingLimit: null, postBookingRedirect: null, questions: [], ...settings });
    await desk.write("availability.choose_event_hours", { id, hours: { uses: hours.id } });
    return id;
  };
  desk.demo = await event({ slug: "demo", title: "Tallybin demo", description: "See Tallybin on your own stock list.", durationMinutes: 45, afterBufferMinutes: 15,
    questions: [{ kind: "single_choice", label: "Which plan are you looking at?", required: true, options: Object.keys(plans).map(value => ({ value, label: value })) }] });
  desk.checkIn = await event({ slug: "check-in", title: "Customer check-in", description: "Billing and set-up questions for existing customers.", durationMinutes: 30, afterBufferMinutes: 0 });
  desk.planQuestion = (await desk.ok("event.get", { id: desk.demo })).questions[0].key;
  await desk.write("delivery.check", {});
  for (const id of [desk.demo, desk.checkIn]) await desk.write("event.publish", { id });
}
/** The customer picks a time on the booking page, through a tracked or private link. */
async function visit(desk, item, startAt, attribution, link) {
  const page = `book/${desk.key}/demo`, choice = { startAt, inviteeTimezone: item.zone, ...(link ? { link } : {}) };
  const { nonce } = await desk.customer(page + "/selection", choice);
  return desk.customer(page + "/confirm", { ...choice, nonce, attribution, ...details(item), answers: answers(desk, item) });
}
/** Where a calendar is connected the agent cannot book, so it holds the time and the customer accepts it. */
async function offer(desk, item, startAt) {
  const { hostId, events } = await desk.ok("booking_links.events"), { revision } = events.find(event => event.eventTypeId === desk.demo);
  const { id } = await desk.write("booking_links.offer_times", { hostId, eventTypeId: desk.demo, revision, offeredStarts: [startAt], prospect: { name: item.name, email: item.email } });
  const { meta } = await desk.agent("booking_links.handoff", { id });
  const url = new URL(meta["com.runeditrun/private-booking-url"]);
  for (const [key, value] of Object.entries(tags[item.source])) url.searchParams.set(key, value);
  const { link, ...attribution } = Object.fromEntries(url.searchParams);
  return (await visit(desk, item, startAt, attribution, link)).bookingReference;
}
async function agentBooks(desk, item, startAt, attribution, eventTypeId = desk.demo) {
  const booked = await desk.agent("bookings.create", { eventTypeId, startAt, ...details(item), answers: eventTypeId === desk.demo ? answers(desk, item) : {}, attribution, idempotency_key: randomUUID() });
  return booked.error === "calendar_write_required" ? offer(desk, item, startAt) : booked.value.id;
}
async function agentCancels(desk, id, reason) {
  const { occurrence } = await desk.ok("bookings.read", { id });
  return desk.agent("bookings.cancel", { id, occurrenceId: occurrence.id, reason, idempotency_key: randomUUID() });
}
async function agentMoves(desk, item, date, hour, reason) {
  const { occurrence } = await desk.ok("bookings.read", { id: item.id });
  const moved = await desk.agent("bookings.reschedule", { id: item.id, occurrenceId: occurrence.id, startAt: at(date, hour, desk.zone), inviteeTimezone: item.zone, reason, idempotency_key: randomUUID() });
  if (!moved.error) Object.assign(item, { date, hour });
  return moved;
}
/** Book with a colleague first, then release the old time. The source belongs to the customer, so it goes along. */
async function handOver(item, to, date, hour) {
  const from = desks[item.desk], { attribution } = await from.ok("bookings.read", { id: item.id });
  const id = await agentBooks(desks[to], item, at(date, hour, desks[to].zone), attribution);
  assert.ok(!(await agentCancels(from, item.id, `${from.name} is ill. Moved to ${desks[to].name}`)).error);
  Object.assign(item, { id, desk: to, date, hour });
}
/** The minute job, then the marks. The salesperson says who came, so the agent has evidence. */
async function endOf(...dates) {
  await Promise.all(all.map(desk => desk.runtime.scheduled()));
  for (const item of Object.values(call)) {
    if (!dates.includes(item.date) || !["kept", "no_show"].includes(item.ending)) continue;
    const desk = desks[item.desk], { bookings: [{ occurrence }] } = await desk.ok("bookings.outcomes", { id: item.id });
    await desk.write("bookings.attendance", { id: item.id, occurrenceId: occurrence.id, status: item.ending === "kept" ? "attended" : "no_show",
      note: `${desk.name} said so after the call`, previousMarkedAt: null });
  }
}

try {
  for (const item of opened) if (item.status === "rejected") throw item.reason;
  // Calendar sign-in and Google's events use one shared fixture, so set up one desk at a time.
  for (const desk of all) await setUp(desk);
  await Promise.all(all.map(async desk => {
    for (const item of Object.values(call).filter(entry => entry.seller === desk.key)) {
      const startAt = at(item.date, item.hour, desk.zone);
      if (askedTheAgent.has(item.source)) item.id = await agentBooks(desk, item, startAt, tags[item.source]);
      else {
        const booked = await visit(desk, item, startAt, tags[item.source]);
        Object.assign(item, { id: booked.bookingReference, manage: new URL(booked.manageUrl).pathname.slice(1) });
      }
    }
  }));

  setClock("2027-01-12T12:30:00Z", "Tuesday 07:30 in New York. Owen is ill today and tomorrow.");
  const { nadia, owen, priya } = desks;
  await owen.write("availability.save_closures", { blockUsHolidays: false, reopenedHolidays: [], timeOff: [{ startDate: day.tue, endDate: day.wed }] });
  const affected = await owen.ok("bookings.list", { fromDate: day.tue, throughDate: day.wed, state: "confirmed" });
  assert.equal(affected.totalCount, 5);
  await handOver(call.O3, "nadia", day.tue, 11);
  await handOver(call.O4, "nadia", day.tue, 13);
  await handOver(call.O6, "priya", day.tue, 13);
  for (const [item, date, hour] of [[call.O5, day.thu, 13], [call.O7, day.fri, 10]]) assert.ok(!(await agentMoves(owen, item, date, hour, "Owen is ill")).error);
  for (const { seller, name, email, zone, ...window } of requests) {
    const page = `events/${seller}/demo/request`, body = { inviteeName: name, inviteeEmail: email, inviteeTimezone: zone, windows: [window] };
    const { nonce } = await desks[seller].customer(page + "/review", body);
    await desks[seller].customer(`${page}?nonce=${nonce}`, body);
  }

  setClock("2027-01-13T00:30:00Z", "Tuesday 19:30. Somebody puts an appointment on Priya's Google calendar over Gordon's call.");
  await endOf(day.mon, day.tue);
  priya.outsideEvents.push({ start: at(day.wed, 10, pacific), end: at(day.wed, 11, pacific) });
  const clash = await priya.ok("availability.diagnose", { id: priya.demo, startAt: at(call.P4.date, call.P4.hour, pacific) });
  assert.ok(clash.exclusions.includes("calendar_busy"));
  if ((await agentMoves(priya, call.P4, day.wed, 14, "Priya has another appointment")).error) {
    await priya.owner(`bookings/${call.P4.id}/reschedule`, { startAt: at(day.wed, 14, pacific), inviteeTimezone: pacific, reason: "Priya has another appointment" });
    call.P4.hour = 14;
  }
  // Petra is already a customer with a billing question. She booked a demo.
  const { attribution } = await nadia.ok("bookings.read", { id: call.N10.id });
  assert.ok(!(await agentCancels(nadia, call.N10.id, "Wrong kind of call")).error);
  call.N10.id = await agentBooks(nadia, call.N10, at(day.thu, 11, eastern), attribution, nadia.checkIn);

  setClock("2027-01-14T00:50:00Z", "Wednesday 19:50.");
  await endOf(day.wed);
  setClock("2027-01-14T01:00:00Z", "Wednesday 20:00. Vera asks never to be contacted again. Imani moves her own call to Friday.");
  const stoppedAt = new Date().toISOString();
  for (const desk of all) await desk.write("clients.stop", { email: call.P7.email });
  if ((await agentCancels(priya, call.P7.id, "Asked never to be contacted again")).error) await priya.owner(`bookings/${call.P7.id}/cancel`, { reason: "Asked never to be contacted again" });
  const friday = { startAt: at(day.fri, 11, eastern), inviteeTimezone: eastern }, { nonce } = await nadia.customer(call.N7.manage + "/reschedule/selection", friday);
  await nadia.customer(call.N7.manage + "/reschedule", { ...friday, nonce });
  Object.assign(call.N7, { date: day.fri, hour: 11 });

  setClock("2027-01-14T13:00:00Z", "Thursday 08:00. Colin cancels his 14:00.");
  await owen.customer(call.O9.manage + "/cancel", { reason: "Budget frozen" });
  setClock("2027-01-15T01:00:00Z", "Thursday 20:00.");
  await endOf(day.thu);
  setClock("2027-01-16T00:30:00Z", "Friday 19:30. Marguerite asks how the week went.");
  await endOf(day.fri);
  assert.deepEqual(all.flatMap(desk => desk.mail.filter(message => message.to === call.P7.email && message.at >= stoppedAt)), []);

  // From here the agent uses only what Dial tells it.
  const week = { fromDate: day.mon, throughDate: day.fri }, read = [], unused = {}, closed = {}, asked = [];
  const count = (table, key, by = 1) => { table[key] = (table[key] ?? 0) + by; };
  for (const desk of all) {
    const attendance = (await desk.ok("reports.scheduling", week)).tiles.find(tile => tile.key === "attendance");
    assert.equal(attendance.figures.find(figure => figure.key === "unmarked").value, 0);
    for (const status of ["attended", "no_show"]) {
      const { bookings } = await desk.ok("reports.drill_through", { ...week, tile: "attendance", bucket: status });
      for (const booking of bookings) read.push({ desk: desk.key, status, source: booking.attribution.utm_source ?? "not known", plan: booking.answers[0]?.value });
    }
    for (const date of (await desk.ok("availability.capacity", { eventTypeId: desk.demo, ...week })).dates) {
      if (date.status === "not_offered") (closed[desk.key] ??= []).push(date.date);
      for (const run of date.unusedStarts ?? []) for (let step = 0; step < run.starts; step++) (unused[desk.key] ??= []).push(new Date(Date.parse(run.firstStartAt) + step * run.everyMinutes * 60000).toISOString());
    }
    for (const { inviteeName } of (await desk.ok("requests.list", { state: "submitted" })).requests) asked.push(`${desk.key}: ${inviteeName}`);
  }
  const summarise = rows => {
    const kept = rows.filter(row => row.status === "attended"), bySeller = {}, bySource = {}, dollars = {};
    for (const row of kept) { count(bySeller, row.desk); count(bySource, row.source); if (row.plan) count(dollars, row.desk, plans[row.plan]); }
    return { kept: kept.length, noShows: rows.length - kept.length, bySeller, bySource, dollars };
  };
  const answer = { ...summarise(read), unused: Object.fromEntries(all.map(desk => [desk.key, unused[desk.key] ?? []])), closed, asked: asked.sort() };

  // What really happened, worked out from the story alone. Petra's check-in is not a sale.
  const ended = Object.values(call).filter(item => ["kept", "no_show"].includes(item.ending));
  const taken = new Set([...ended.map(item => `${item.desk} ${at(item.date, item.hour, sellers[item.desk].zone)}`), `priya ${at(day.wed, 10, pacific)}`]);
  const truth = { ...summarise(ended.map(item => ({ desk: item.desk, status: item.ending === "kept" ? "attended" : "no_show", source: item.source, plan: item.ref === "N10" ? undefined : item.plan }))),
    unused: Object.fromEntries(Object.entries(sellers).map(([key, { zone }]) => [key, Object.values(day).filter(date => !(key === "owen" && [day.tue, day.wed].includes(date)))
      .flatMap(date => [10, 11, 13, 14].map(hour => at(date, hour, zone))).filter(start => !taken.has(`${key} ${start}`))])),
    closed: { owen: [day.tue, day.wed] }, asked: requests.map(item => `${item.seller}: ${item.name}`).sort() };
  const show = ({ unused: starts, ...rest }) => ({ ...rest, unused: Object.fromEntries(Object.entries(starts).map(([key, list]) => [key, list.length])) });
  console.log("\nThe agent reads:", show(answer), "\nThe story says:", show(truth));
  console.log("\nRefused:", refused, "\nMail to Vera after she asked:", priya.mail.filter(item => item.to === call.P7.email && item.at >= "2027-01-14T01").map(item => item.subject));
  trace({ answer, truth });
  assert.ok(isDeepStrictEqual(answer, truth), "The Friday answer differs from the week. Compare the two above.");
  console.log("\nThe Friday answer matches the week.");
} finally {
  await Promise.all(all.map(desk => desk.runtime.close()));
}

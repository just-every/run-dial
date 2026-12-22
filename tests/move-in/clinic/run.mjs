// Moves the clinic in company.mjs into five Dials as an agent would, then runs its first week there.
// Linux with a C compiler, after `rer build`:
//   node tests/move-in/clinic/run.mjs [trace.jsonl]
// The clock really moves, as in tests/agent-door/week-of-calls. The agent uses the door alone. Each person's
// own part is marked: the old account's owner, the host at the end of a visit, and customers on a booking page.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { errorCode } from "../../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "../../agent-door/report-runtime.mjs";
import { at, bookings, capture, capturedAt, eventTypes, people, span, stopped } from "./company.mjs";

if (!process.env.WEEK_CLOCK) {
  const scratch = mkdtempSync(join(tmpdir(), "clinic-week-")), clock = join(scratch, "clock"), library = join(scratch, "clock.so");
  writeFileSync(clock, Buffer.alloc(8));
  execFileSync("cc", ["-shared", "-fPIC", "-O2", "-o", library, fileURLToPath(new URL("../../agent-door/week-of-calls/clock.c", import.meta.url))]);
  const { status } = spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, WEEK_CLOCK: clock, LD_PRELOAD: library } });
  rmSync(scratch, { recursive: true });
  process.exit(status ?? 1);
}
const traceFile = process.argv[2];
if (traceFile) writeFileSync(traceFile, "");
const trace = row => { if (traceFile) appendFileSync(traceFile, JSON.stringify({ at: new Date().toISOString(), ...row }) + "\n"); };
const say = text => { console.log(text); trace({ happened: text }); };
function setClock(instant, happened) {
  const shift = Buffer.alloc(8), file = openSync(process.env.WEEK_CLOCK, "r+");
  shift.writeBigInt64LE(readFileSync(process.env.WEEK_CLOCK).readBigInt64LE() + BigInt(Math.round((Date.parse(instant) - Date.now()) / 1000)));
  writeSync(file, shift);
  closeSync(file);
  say(`${instant}  ${happened}`);
}

const scopes = new Map(JSON.parse(readFileSync("agent-surface.json", "utf8")).tools.map(tool => [tool.name, tool.scope]));
const refused = [];
async function open(host) {
  const mail = [], runtime = await reportRuntime({ async interceptMail(request) {
    const { personalizations, subject } = await request.json();
    mail.push({ to: personalizations[0].to[0].email, subject });
  } });
  runtime.release();
  const call = async (tool, args = {}) => {
    const full = `dial.${tool}`, answer = await runtime.privateTool(full, args, scopes.get(full)), value = answer.result?.structuredContent;
    const error = value === undefined || answer.result.isError ? errorCode(answer) ?? String(answer.status) : undefined;
    if (error) refused.push(`${host} ${full} ${error}`);
    trace({ host, tool: full, args: args.files ? { files: args.files.length } : args, ...(error ? { error, answer: answer.result ?? answer.body } : { answer: value }) });
    return { value, error, answer };
  };
  const ok = async (tool, args) => { const { value, error, answer } = await call(tool, args); assert.ok(!error, `${host} ${tool}: ${error} ${JSON.stringify(answer.result ?? answer.body)?.slice(0, 600)}`); return value; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  let visitors = 0;
  const customer = async (path, body) => {
    const response = await runtime.request(`${runtime.origin}/api/public/${path}`, { method: "POST", body: JSON.stringify(body),
      headers: { Origin: runtime.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors}` } });
    return { status: response.status, body: await response.json() };
  };
  return { host, mail, runtime, call, ok, write, customer };
}
const files = (host, list, state) => capture(host, list, state).map(({ name, bytes }) => ({ name, text: bytes.toString("utf8") }));

/** Preview, save and apply one capture, as its tools describe. */
async function moveIn(desk, list, state) {
  const args = { files: files(desk.host, list, state) }, seen = await desk.ok("move_in.preview", args);
  const saved = await desk.write("move_in.prepare", args), named = { jobId: saved.jobId, fingerprint: saved.fingerprint };
  assert.deepEqual([saved.bookings, saved.notHeld], [seen.bookings, seen.notHeld]);
  let calls = 0, step;
  do { step = await desk.write("move_in.apply", named); calls++; } while (step.state !== "completed" && calls < 60);
  assert.equal(step.state, "completed");
  return { ...saved, calls };
}
const old = bookings.map(item => ({ ...item })), find = ref => old.find(item => item.ref === ref);
const hostsOf = item => item.type === "review" ? ["zoe", "soren"] : [item.host];
const standing = host => old.filter(item => !item.cancelled && hostsOf(item).includes(host));
const list = desk => desk.ok("bookings.list", { limit: 500 }).then(value => value.bookings);
/** Every time the old scheduler has given somebody, against what Dial holds for that person. */
async function reconcile(desk, now) {
  const held = (await list(desk)).filter(item => item.imported && item.state !== "cancelled"), missing = [];
  const want = standing(desk.host).filter(item => span(item).start > now);
  for (const item of want) if (!held.some(row => row.occurrence.startAt === span(item).start && row.occurrence.endAt === span(item).end && row.inviteeEmail === item.email)) missing.push(item.ref);
  const extra = held.filter(row => row.occurrence.startAt > now && !want.some(item => span(item).start === row.occurrence.startAt && item.email === row.inviteeEmail)).map(row => row.occurrence.startAt);
  return { want: want.length, missing, extra };
}
const desks = [];
try {
  setClock("2027-01-04T06:35:00Z", "Monday. The five captures are saved; the old scheduler is still open.");
  const opened = await Promise.allSettled(Object.keys(people).map(open));
  for (const item of opened) if (item.status === "fulfilled") desks.push(item.value); else throw item.reason;
  const at5 = work => Promise.all(desks.map(work)), desk = Object.fromEntries(desks.map(item => [item.host, item]));
  await at5(async item => {
    item.first = await moveIn(item, old);
    const { want, missing, extra } = await reconcile(item, capturedAt);
    item.closed = item.first.notHeld;
    say(`${item.host}: ${want - missing.length} of ${want} bookings arrived in ${item.first.calls} calls; not held ${JSON.stringify(missing)}; extra ${extra.length}`);
    assert.deepEqual(missing, old.filter(booking => booking.host === item.host && booking.type === "class").map(booking => booking.ref));
    assert.deepEqual(extra, []);
    assert.equal(item.closed.length, missing.length);
  });
  // Dial has no calendar for the company, so each person's Dial learns who said stop.
  await at5(async item => { for (const email of stopped) await item.write("clients.stop", { email }); });
  await at5(async item => {
    const profile = await item.ok("profile.get");
    await item.write("profile.save", { handle: profile.handle, name: profile.name, timezone: profile.timezone, title: "Larkmere Clinic", biography: "Book a visit with Larkmere Clinic.", focusAreas: [], socialProof: [] });
    item.types = {};
    for (const type of eventTypes.filter(entry => entry.hosts.includes(item.host) && !entry.off)) {
      const arrived = item.first.eventTypes.find(entry => entry.oldLink.endsWith(`/${type.slug}`));
      if (arrived.arrives === "not_moved") continue;
      const event = await item.ok("event.get", { id: arrived.eventTypeId });
      const place = event.locationValue ? {} : { locationType: "fixed_link", locationLabel: "Video call", locationValue: `https://zoom.example.com/my/${item.host}` };
      const details = Object.fromEntries(["title", "slug", "description", "durationMinutes", "durationOptionsMinutes", "color", "locationType", "locationLabel", "locationValue", "listed", "slotIncrementMinutes", "postBookingRedirect"].filter(key => key in event).map(key => [key, event[key]]));
      await item.write("event.update_details", { id: event.id, details: { ...details, ...place, questions: event.questions.map(({ key, kind, label, required, options }) => ({ key, kind, label, required, options })),
        minimumNoticeMinutes: type.settings.notice ?? 240, bookingHorizonDays: type.settings.horizon ?? 60, beforeBufferMinutes: type.settings.before ?? 0, afterBufferMinutes: type.settings.after ?? 0, hostDayBookingLimit: type.settings.daily ?? null } });
      item.types[type.key] = event.id;
    }
  });

  setClock("2027-01-04T07:00:00Z", "One person books, one moves and one cancels at the old scheduler. Then its owner turns the event types off.");
  old.push({ ...find("soren-1"), ref: "soren-13", name: "Freja Holm", email: "freja@example.com", day: "2027-01-06", time: "15:00" });
  const shift = (ref, next, day, time) => { const item = find(ref); Object.assign(item, { cancelled: true, movedTo: next }); old.push({ ...item, ref: next, day, time, cancelled: false, movedTo: undefined }); };
  shift("renee-2", "renee-2b", "2027-01-07", "16:00");
  find("tomasz-2").cancelled = true;
  setClock("2027-01-04T07:12:00Z", "The last capture, after the old event types are off.");
  const catchUp = async (item, moment) => {
    const saved = await moveIn(item, old, { capturedAt: moment });
    const { openDifferences } = await item.ok("move_in.status");
    for (const { bookingId, kind } of openDifferences) await item.write("move_in.settle", { bookingId, action: { moved: "follow", cancelled: "release" }[kind] });
    const left = await item.ok("move_in.status"), { missing, extra } = await reconcile(item, moment);
    assert.equal(left.openDifferences.length, 0);
    assert.deepEqual([missing, extra], [old.filter(booking => booking.host === item.host && booking.type === "class" && span(booking).start > moment).map(booking => booking.ref), []]);
    return { settled: openDifferences.map(difference => difference.kind), arrived: saved.bookings.arriving };
  };
  for (const [index, result] of (await at5(item => catchUp(item, "2027-01-04T07:12:00.000Z"))).entries()) say(`${desks[index].host}: ${JSON.stringify(result)}`);
  await at5(async item => {
    // A time Dial does not hold is closed by hand on every event type of that day.
    const zone = people[item.host].zone;
    for (const { keepFreeFrom, keepFreeUntil } of item.closed) for (const id of Object.values(item.types)) {
      const hostDate = keepFreeFrom.slice(0, 10), minute = instant => Math.round((Date.parse(instant) - Date.parse(at(hostDate, "00:00", zone))) / 60000);
      const windows = [[540, 750], [780, 1080]].flatMap(([start, end]) => [[start, Math.min(end, minute(keepFreeFrom))], [Math.max(start, minute(keepFreeUntil)), end]]).filter(([start, end]) => end > start).map(([startMinute, endMinute]) => ({ startMinute, endMinute }));
      await item.write("event.save_date_override", { id, override: { hostDate, mode: "open", windows } });
    }
    await item.write("delivery.check", {});
    for (const id of Object.values(item.types)) await item.write("event.publish", { id });
    item.status = await item.ok("move_in.status");
  });
  setClock("2027-01-04T07:30:00Z", "Dial is open. No offered start may touch a time the old scheduler has given away.");
  await at5(async item => {
    let offered = 0;
    for (const id of Object.values(item.types)) for (const from of ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01", "2027-02-08"]) {
      const { slots = [] } = await item.ok("availability.slots", { eventTypeId: id, week: from, inviteeTimezone: "UTC" });
      offered += slots.length;
      const { zone, leave } = people[item.host];
      if (leave) for (const slot of slots) assert.ok(slot.startAt < at(leave[0], "00:00", zone) || slot.startAt > at(leave[1], "23:59", zone), `${item.host} is on leave at ${slot.startAt}`);
      for (const slot of slots) for (const booking of standing(item.host)) { const { start, end } = span(booking); assert.ok(slot.startAt >= end || slot.endAt <= start, `${item.host} offers ${slot.startAt} over ${booking.ref}`); }
    }
    say(`${item.host}: ${offered} starts offered, none over an existing booking; old links without a Dial page: ${item.status.oldLinksWithoutDialPage.length}`);
  });

  const visit = async (item, key, startAt, who) => {
    const { handle } = await item.ok("profile.get"), event = await item.ok("event.get", { id: item.types[key] }), page = `book/${handle}/${event.slug}`, choice = { startAt, inviteeTimezone: "Europe/London" };
    const selected = await item.customer(`${page}/selection`, choice);
    if (selected.status >= 400) return selected;
    const answers = Object.fromEntries(event.questions.filter(question => question.required).map(question => [question.key, question.kind === "multiple_choice" ? [question.options[0].value] : question.options[0]?.value ?? "Synthetic answer"]));
    return item.customer(`${page}/confirm`, { ...choice, nonce: selected.body.nonce, name: who.split("@")[0], email: who, answers });
  };
  const firstSlot = async (item, key, day) => (await item.ok("availability.slots", { eventTypeId: item.types[key], week: day, inviteeTimezone: "UTC" })).slots.find(slot => slot.startAt.startsWith(day))?.startAt;
  const fresh = [];
  const book = async (host, key, day, who) => { const startAt = await firstSlot(desk[host], key, day), answer = await visit(desk[host], key, startAt, who); assert.ok(answer.status < 300, `${host} ${key} ${startAt} ${JSON.stringify(answer.body)}`); fresh.push({ host, who, startAt }); };
  await book("zoe", "followup", "2027-01-06", "ines@example.com");
  await book("renee", "nutrition", "2027-01-07", "omar@example.com");
  await book("priya", "counselling", "2027-01-06", "lena@example.com");
  await book("soren", "posture", "2027-01-07", "nils@example.com");
  // A customer goes for a time that a moved-in booking holds.
  const taken = span(find("zoe-6")).start, refusal = await visit(desk.zoe, "assessment", taken, "late@example.com");
  assert.ok(refusal.status >= 400, "a moved-in booking's time must not sell again");
  // A moved-in customer asks the agent to move them.
  const theirs = (await list(desk.zoe)).find(row => row.occurrence.startAt === taken);
  const asked = await desk.zoe.call("bookings.cancel", { id: theirs.id, occurrenceId: theirs.occurrence.id, reason: "Asked by phone", idempotency_key: randomUUID() });
  say(`A moved-in customer asks the agent to cancel: ${asked.error}. ${asked.answer.result?.structuredContent?.next ?? ""}`);

  for (const [moment, text] of [["2027-01-05T18:30:00Z", "Tuesday evening."], ["2027-01-06T18:30:00Z", "Wednesday evening. One person moved twice and one cancelled through their old links."], ["2027-01-08T19:00:00Z", "Friday evening."]]) {
    setClock(moment, text);
    if (moment.startsWith("2027-01-06")) {
      shift("tomasz-3", "tomasz-3b", "2027-01-25", "10:00"); shift("tomasz-3b", "tomasz-3c", "2027-01-26", "16:00");
      find("priya-7").cancelled = true;
      await Promise.all([desk.tomasz, desk.priya].map(async item => say(`${item.host}: ${JSON.stringify(await catchUp(item, new Date().toISOString()))}`)));
    }
    for (let minute = 0; minute < 3; minute++) await at5(item => item.runtime.scheduled());
    // The clock jumps days between these evenings, so let what is due go out before it does.
    await at5(async item => {
      const due = "SELECT count(*) AS n FROM delivery_outbox WHERE state IN ('pending','processing') AND next_attempt_at<=?";
      for (let wait = 0; wait < 80 && await item.runtime.db.prepare(due).bind(new Date().toISOString()).first("n"); wait++) await new Promise(done => setTimeout(done, 250));
    });
    // The host says who came; the agent records it.
    await at5(async item => {
      for (const row of await list(item)) if (row.state !== "cancelled" && !row.attendance && row.occurrence.endAt < new Date().toISOString())
        await item.write("bookings.attendance", { id: row.id, occurrenceId: row.occurrence.id, status: "attended", note: `${people[item.host].name} said so`, previousMarkedAt: null });
    });
  }
  const totals = await at5(async item => {
    const rows = await list(item), movedIn = new Set(rows.filter(row => row.imported).map(row => row.inviteeEmail)), week = rows.filter(row => row.state !== "cancelled" && row.occurrence.startAt < "2027-01-09");
    const source = standing(item.host).filter(booking => span(booking).start < "2027-01-09" && booking.type !== "class").length + fresh.filter(entry => entry.host === item.host).length;
    assert.deepEqual(item.mail.filter(sent => movedIn.has(sent.to) || stopped.includes(sent.to)), [], "Dial must not write to anybody the old scheduler serves");
    for (const entry of fresh.filter(row => row.host === item.host)) {
      const sent = item.mail.filter(row => row.to === entry.who).map(row => row.subject);
      assert.equal(sent.filter(subject => /remind|upcoming|tomorrow|coming up/iu.test(subject)).length, 1, `${entry.who}: ${JSON.stringify(sent)}`);
      assert.equal(sent.length, 2, `${entry.who}: ${JSON.stringify(sent)}`);
    }
    assert.equal(week.length, source, `${item.host} counts the week's visits once`);
    assert.ok(week.every(row => row.attendance));
    return { host: item.host, week: week.length, mail: item.mail.length };
  });
  say(JSON.stringify(totals));
  say(`Refused calls: ${JSON.stringify(refused)}`);
} finally {
  await Promise.allSettled(desks.map(item => item.runtime.close()));
}

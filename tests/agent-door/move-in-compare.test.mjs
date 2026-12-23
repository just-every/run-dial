import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { month, monthFiles, totals } from "../move-in/old-month.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract(["DATA-003", "AGENT-001"], "an owner's agent sees what Dial would have done with the old scheduler's past month, case by case, and reading it changes nothing", async () => {
  const mail = [], r = await reportRuntime({ async interceptMail(request) { mail.push(await request.json()); } });
  r.release();
  try {
    const call = (tool, args = {}) => r.privateTool(`dial.move_in.${tool}`, args, "dial:move-in");
    const ok = async (...args) => { const answer = await call(...args); assert.ok(!errorCode(answer), JSON.stringify(answer.result)); return answer.result.structuredContent; };
    // Every table but the door's own log of who called.
    const tables = (await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'agent_door%' ORDER BY name").all()).results.map(row => row.name);
    const state = async () => {
      const all = {};
      for (const name of tables) all[name] = (await r.db.prepare(`SELECT count(*) AS n FROM "${name}"`).first("n"));
      for (const name of ["bookings", "booking_occurrences", "event_types", "delivery_outbox", "payment_holds", "ik_jobs"]) all[`${name} rows`] = JSON.stringify((await r.db.prepare(`SELECT * FROM "${name}"`).all()).results);
      return all;
    };
    const unchanged = async work => { const before = await state(), answer = await work(); assert.deepEqual(await state(), before, "reading the comparison writes nothing"); return answer; };
    const november = { fromDate: "2026-11-01", throughDate: "2026-11-30" }, files = monthFiles();

    const none = await unchanged(() => ok("compare", november));
    assert.deepEqual([none.cases, none.measures, none.examples], [0, [], []]);
    assert.match(none.headline, /holds no records/);

    const checked = (answer, starting) => {
      assert.deepEqual(Object.keys(answer).sort(), ["basis", "cases", "examples", "headline", "measures", "not_compared", "period", "ran_at", "url"]);
      assert.equal(answer.basis, "replay");
      assert.deepEqual(answer.period, { from: "2026-11-01T05:00:00.000Z", to: "2026-12-01T06:00:00.000Z" });
      assert.equal(answer.cases, totals.cases);
      const measure = label => answer.measures.find(item => item.label === label);
      assert.deepEqual([measure("Offered at the same time").new, measure("Refused, and why").new, measure("Mail to clients").new], [totals.offered, totals.refused, totals.mail]);
      assert.deepEqual(["Times open to clients while the business was taken"].map(label => [measure(label).old, measure(label).new, measure(label).better]), [[...totals.open, "old"]]);
      assert.deepEqual([measure("Times two visits met").old, measure("Times two visits met").new], totals.met);
      assert.deepEqual([measure("No-shows recorded").old, measure("No-shows recorded").new, measure("No-shows recorded").better], [totals.noShows, null, null]);
      assert.deepEqual([measure("Cancellations recorded").old, measure("Cancellations recorded").new], [totals.cancellations, null]);
      assert.equal(measure("Mail to clients").old, null);
      assert.ok(answer.measures.length <= 8 && answer.examples.length <= 12 && answer.not_compared.length <= 6);
      // The worst are there: a real visit refused, and time left open while the business was with somebody else.
      assert.ok(answer.examples.some(item => item.better === "old" && item.new.startsWith("Refused: ")));
      // Nobody can tell who booked it, and the desk could have entered it in Dial too.
      assert.ok(answer.examples.some(item => item.better === null && item.new.includes("minimum notice") && item.new.endsWith("entered it yourself") && item.note.includes("40 minutes ahead") && item.note.includes(starting ? "starting setting" : "in Dial now")));
      assert.ok(answer.examples.some(item => item.new === "Left open for booking" && item.old.includes("Group workshop")));
      assert.ok(!/Visitor|visitor-|Private words|@/.test(JSON.stringify(answer)), "no client is named or quoted");
    };
    const given = await unchanged(() => ok("compare", { ...november, files }));
    checked(given, true);

    // A saved plan answers without the files, before anything is moved in.
    const saved = await ok("prepare", { files, idempotency_key: randomUUID() });
    checked(await unchanged(() => ok("compare", november)), true);

    // The owner's page has every case, each as the table made by hand has it.
    const response = await r.request(`${r.origin}/api/app/move-in/comparison?from=2026-11-01&through=2026-11-30`, { headers: { Cookie: r.cookie } });
    assert.equal(response.status, 200);
    const { all, url } = await response.json();
    // The link opens where this owner's settings are: under setup until setup is finished.
    assert.equal(url, `${r.origin}/setup/settings?from=2026-11-01&through=2026-11-30#old-scheduler`);
    const troubled = month.filter(row => row.dial && row.dial !== "offered").length + month.filter(row => row.sold).length;
    const { examples, not_compared } = await ok("compare", november);
    assert.match(not_compared[0], new RegExp(`${troubled - examples.length} more cases`), "examples that are cut short say so");
    const cases = all.filter(item => item.new !== "Left open for booking"), expected = month.filter(row => row.dial);
    assert.equal(cases.length, expected.length);
    for (const row of expected) assert.ok(cases.some(item => item.at === row.at && item.new.includes(row.dial === "offered" ? "Offered" : row.dial)), `row ${row.n}: ${row.dial} ${JSON.stringify(cases.filter(item => item.at === row.at))}`);
    assert.equal(all.length - cases.length, month.filter(row => row.sold).length);

    // Moved in, the event types are Dial's own, and the owner's settings decide.
    let step;
    for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await ok("apply", { jobId: saved.jobId, fingerprint: saved.fingerprint, idempotency_key: randomUUID() });
    checked(await unchanged(() => ok("compare", november)), false);
    await r.db.prepare("UPDATE event_types SET minimum_notice_minutes=30,after_buffer_minutes=15").run();
    assert.equal((await r.db.prepare("UPDATE operator_setup_identity SET onboarding_completed_at=? WHERE singleton_key='default'").bind(new Date().toISOString()).run()).meta.changes, 1);
    const tuned = await ok("compare", november);
    assert.equal(tuned.url, `${r.origin}/app/settings?from=2026-11-01&through=2026-11-30#old-scheduler`);
    assert.ok(!tuned.examples.some(item => item.new.includes("minimum notice")));
    assert.match(tuned.measures.find(item => item.label === "Times open to clients while the business was taken").new, /^3 left open/, "only the visits Dial does not hold are left");

    const quiet = await unchanged(() => ok("compare", { fromDate: "2026-09-01", throughDate: "2026-09-30" }));
    assert.deepEqual([quiet.cases, quiet.measures, quiet.examples], [0, [], []]);
    assert.match(quiet.headline, /quiet period or missing records/);
    assert.equal(errorCode(await call("compare", { fromDate: "2026-11-30", throughDate: "2026-11-01" })), "move_in_refused");
    assert.deepEqual([mail, r.calls], [[], []]);
    await r.stop();
    assert.ok(errorCode(await call("compare", november)), "Stop ends this read too");
  } finally { await r.close(); }
});

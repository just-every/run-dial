import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { capture } from "../move-in/clinic/company.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const day = offset => new Date(Date.now() + (20 + offset) * 86_400_000).toISOString().slice(0, 10), zones = { zoe: "Europe/London", soren: "Europe/Copenhagen" };
const text = files => files.map(({ name, bytes }) => ({ name, text: bytes.toString("utf8") }));
const visit = (host, type, n, extra = {}) => ({ ref: `shared-${host}-${n}`, host, type, name: `Visitor ${host} ${n}`, email: `${host}-${n}@example.invalid`, day: day(n), time: "10:00", zone: zones.zoe, ...extra });

contract(["TEAM-001", "DATA-002", "DATA-003", "AGENT-001"], "two people whose old accounts share a team event type and a visit both move in", async () => {
  const r = await reportRuntime({ async interceptMail() {} });
  r.release();
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, args, tool.startsWith("move_in.") ? "dial:move-in" : /\.(add|save)$/.test(tool) ? "dial:write" : "dial:read");
  const ok = async (tool, args) => { const answer = await call(tool, args); assert.ok(!errorCode(answer), `${tool} ${JSON.stringify(answer.result ?? answer.message)}`); return answer.result.structuredContent; };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });
  let captures = 0;
  const files = (host, list) => text(capture(host, list, { capturedAt: new Date(Date.now() + 60_000 * captures++).toISOString() }));
  const moveIn = async (person, list) => {
    const job = await write("move_in.prepare", { files: files(person, list), person });
    let step; for (let n = 0; n < 20 && step?.state !== "completed"; n++) step = await write("move_in.apply", { jobId: job.jobId, fingerprint: job.fingerprint });
    assert.equal(step.state, "completed");
    return job;
  };
  const names = async person => (await ok("bookings.list", { person })).bookings.filter(item => item.state !== "cancelled").map(item => item.inviteeName).sort();
  const notHeld = async () => (await ok("move_in.status", {})).notHeld.map(item => `${item.person?.handle ?? "zoe"} ${item.title} ${item.startAt.slice(0, 10)}`).sort();
  try {
    // "intro" is the whole team's round robin; "review" has both of them in one visit, and stands in both accounts.
    const hers = visit("zoe", "assessment", 1), herIntro = visit("zoe", "intro", 2), both = visit("zoe", "review", 3), his = visit("soren", "posture", 4), hisIntro = visit("soren", "intro", 5);
    const off = visit("zoe", "review", 6, { cancelled: true }), list = [hers, herIntro, both, his, hisIntro, off];
    await write("profile.save", { handle: "zoe", name: "Zoë Åkesson", title: "Physiotherapist", biography: "Hands and feet.", timezone: zones.zoe, focusAreas: [], socialProof: [] });
    await write("people.add", { handle: "soren", name: "Søren Møller", title: "Physiotherapist", biography: "Backs.", timezone: zones.soren, focusAreas: [], socialProof: [] });
    const zoes = await moveIn("zoe", list);
    assert.match(zoes.arrivingChanged.find(item => item.title === "Joint case review").note, /with Søren Møller too\. .*close the time for Søren Møller/u);

    const review = await ok("move_in.preview", { files: files("soren", list), person: "soren" });
    assert.equal(review.mode, "first");
    assert.equal(review.bookings.arriving, 2, "his own visit and his own round robin call");
    assert.deepEqual(review.notHeld.map(item => [item.title, item.client, item.person.handle, item.startAt.slice(0, 10)]), [["Joint case review", null, "soren", both.day]], "the client stands with her booking, and the service is nobody's name");
    assert.match(review.notHeld[0].why, /once, on the calendar of Zoë Åkesson, and not on this one/u);
    const sorens = await moveIn("soren", list);
    assert.deepEqual(await names("zoe"), [hers, herIntro, both].map(item => item.name).sort());
    assert.deepEqual(await names("soren"), [his, hisIntro].map(item => item.name).sort());
    assert.deepEqual(await notHeld(), [`soren Joint case review ${both.day}`]);
    const keptFiles = (await r.db.prepare("SELECT DISTINCT name FROM ik_originals WHERE job_id=? ORDER BY name").bind(sorens.jobId).all()).results.map(row => row.name);
    assert.deepEqual(keptFiles, ["catch-up-records.json", "manifest.json"], "a shared client, past or cancelled too, is saved once, with the move that brought them in");
    assert.ok((await ok("move_in.compare", { person: "soren" })).headline, "his own past is read from that extract");

    // New visits of the team's own type go to whoever has them, also after somebody else's account moved in.
    const nextIntro = visit("zoe", "intro", 7), nextBoth = visit("zoe", "review", 9);
    list.push(nextIntro, nextBoth);
    // The visit they share moves, and his files come first, before hers say so.
    Object.assign(both, { cancelled: true, movedTo: "shared-moved" }); const moved = visit("zoe", "review", 10, { ref: "shared-moved", name: both.name, email: both.email });
    list.push(moved); hisIntro.host = "zoe";
    await moveIn("soren", list);
    await moveIn("zoe", list);
    assert.ok((await names("zoe")).includes(nextIntro.name));
    assert.deepEqual(await names("soren"), [his, hisIntro, nextBoth].map(item => item.name).sort(), "a visit both have is held by the one whose files name it first");
    assert.deepEqual(await notHeld(), [`soren Joint case review ${moved.day}`, `zoe Free intro call ${hisIntro.day}`, `zoe Joint case review ${nextBoth.day}`]);
    const { openDifferences } = await ok("move_in.status", {});
    assert.deepEqual(openDifferences.map(item => [item.name, item.kind]).sort(), [[hisIntro.name, "missing"], [both.name, "moved"]].sort());
    await write("move_in.settle", { bookingId: openDifferences.find(item => item.kind === "moved").bookingId, action: "follow" });
    assert.ok((await ok("bookings.list", { person: "zoe" })).bookings.some(item => item.inviteeName === both.name && item.occurrence.startAt.startsWith(moved.day)));

    // Erasing the client takes the time kept free for the colleague along, and nobody's next capture brings them back.
    const owner = async (path, body) => (await r.api(path, { method: "POST", body: JSON.stringify(body) })).json();
    const { confirmation, expiresAt } = await owner("/api/app/privacy/preview", { email: both.email });
    assert.ok((await owner("/api/app/privacy/erase", { email: both.email, confirmation, expiresAt })).completedAt);
    assert.deepEqual(await notHeld(), [`zoe Free intro call ${hisIntro.day}`, `zoe Joint case review ${nextBoth.day}`]);
    for (const { name } of (await r.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results)
      assert.ok(!JSON.stringify((await r.db.prepare(`SELECT * FROM "${name}"`).all()).results).includes(both.email), `${name} still holds the address`);
    for (const person of ["zoe", "soren"]) assert.ok(!JSON.stringify(await ok("move_in.preview", { files: files(person, list), person })).includes(both.name));

    // A visit Dial does not hold still depends on the old account.
    const late = visit("soren", "class", 30, { others: ["Ada Quist"] });
    await moveIn("soren", [...list, late]);
    const state = await ok("move_in.status", {});
    assert.equal(state.notHeldAhead, 3);
    assert.equal(state.notHeld.find(item => item.startAt.startsWith(late.day)).client, `${late.name}, Ada Quist`, "everybody in a group is named");
    assert.equal(state.bookings.closableOn, day(31));
    assert.equal(state.jobs.find(job => job.jobId === sorens.jobId).fingerprint === sorens.fingerprint, false, "erasure rewrote the plan that named the shared visit");
  } finally { await r.close(); }
});

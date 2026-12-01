import { contract } from "./contract.mjs";
import { runAxe } from "./booking-axe/run-axe.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { evidencePath } from "../scripts/evidence-path.mjs";
import { createServer } from "node:net";

async function webhookPorts() {
  const reservations = await Promise.all(Array.from({ length: 3 }, async () => {
    const server = createServer();
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    return server;
  }));
  const ports = reservations.map(server => server.address().port);
  await Promise.all(reservations.map(server => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))));
  return ports;
}

async function wireJourney(t, feature) {
  const state = await mkdtemp(resolve(tmpdir(), "dial-booking-wire-"));
  const [port, inspector, receiver] = ["webhooks", "calendar-free-hosts"].includes(feature) ? await webhookPorts() : [15754, 15755, 15756];
  const origin = `http://127.0.0.1:${port}`, config = "tests/booking-wire/worker.wrangler.toml";
  const env = { ...process.env, CI: "1", DIAL_REVIEW_ORIGIN: origin, DIAL_WEBHOOK_RECEIVER_PORT: String(receiver), ...(feature==="poll-reminders"?{DIAL_POLL_PHASE:"before-restart",DIAL_POLL_RESTART_STATE:resolve(state,"poll-restart.json")}: {}) };
  let server, nativeRuntime, output = "";
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    if (server?.exitCode === null) { const stopped = new Promise(done => server.once("exit", done)); try { process.kill(-server.pid, "SIGTERM"); } catch { server.kill("SIGTERM"); } await stopped; }
    await nativeRuntime?.dispose();
    const evidence = output.replace(/\/manage\/(?:invite\/|calendar\/(?:reschedule|cancel)\/)?[^/?\s"'<>]+/gu, "/manage/[redacted]").replace(/([?&](?:link|token)=)[^&\s"'<>]+/gu, "$1[redacted]");
    await writeFile(evidencePath("booking-wire-worker.log"), evidence); await rm(state, { recursive: true, force: true });
  };
  t.after(cleanup);
  const run = args => new Promise((done, reject) => {
    const child = spawn(args[0], args.slice(1), { env, stdio: "pipe" }); let log = "";
    child.stdout.on("data", chunk => { log += chunk; }); child.stderr.on("data", chunk => { log += chunk; });
    child.on("error", reject); child.on("exit", code => code === 0 ? done(log) : reject(new Error(log)));
  });
  const native = ["webhooks", "confirmation-locale", "google-duplicate-recovery", "request-offer", "calendar-free-hosts", "round-robin"].includes(feature);
  if (!native) await run(["pnpm", "exec", "wrangler", "d1", "migrations", "apply", "dial-booking-wire-test", "--local", "--persist-to", state, "--config", config]);
  const microsoft = ["microsoft", "calendar-correspondence-microsoft"].includes(feature) ? ["--var", "CALENDAR_PROVIDER:microsoft", "--var", "MICROSOFT_OAUTH_CLIENT_ID:synthetic-dial-801-client", "--var", "MICROSOFT_OAUTH_CLIENT_SECRET:synthetic-dial-802-secret"] : [];
  if (native) {
    const { startWebhookRuntime } = await import("./booking-wire/webhook-runtime.mjs");
    nativeRuntime = await startWebhookRuntime({ state, port, origin, receiver });
    if (feature === "confirmation-locale") {
      const db = await nativeRuntime.getD1Database("DB");
      const colours = { background: "#ffffff", ink: "#1d1c1a", accent: "#275b83", buttonInk: "#ffffff" };
      // The owner already read this site's look; the journey edits its values through native HTTP.
      await db.prepare("INSERT INTO site_looks(id,website_url,read_at,name,colours_json,look,created_at,updated_at) VALUES(?,?,?,?,?,'site',?,?)")
        .bind("synthetic-dial-1600", "https://studio.example.test", "2026-01-01T12:00:00.000Z", "Synthetic Studio", JSON.stringify({ read: colours, used: colours, adjusted: [] }), "2026-01-01T12:00:00.000Z", "2026-01-01T12:00:00.000Z").run();
    }
  } else {
    server = spawn("pnpm", ["exec", "wrangler", "dev", "--local", "--persist-to", state, "--config", config, "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector), ...microsoft], { env, stdio: "pipe", detached: true });
    server.stdout.on("data", chunk => { output += chunk; }); server.stderr.on("data", chunk => { output += chunk; });
  }
  for (let attempt = 0; ; attempt++) { if ((server && server.exitCode !== null) || attempt > 480) throw new Error(output.slice(-15000)); try { if ((await fetch(origin + "/health")).ok) break; } catch { /* starting */ } await new Promise(done => setTimeout(done, 125)); }
  assert.equal((await fetch(origin + "/wire/init", { method: "POST" })).status, 200);
  const journey = feature === "google-duplicate-recovery" ? ["node", "tests/booking-wire/google-duplicate-recovery-journey.mjs"] : feature?.startsWith("calendar-correspondence-")
    ? ["node", "tests/booking-wire/calendar-correspondence-journey.mjs", feature.split("-").at(-1)]
    : feature === "microsoft" ? ["node", "tests/booking-wire/microsoft-journey.mjs"] : feature ? ["node", "tests/booking-wire/feature-journey.mjs", feature] : ["node", "tests/booking-wire/journey.mjs"];
  console.log((await run(journey)).trim());
  if(feature==="poll-reminders") {
    const stopped=new Promise(done=>server.once("exit",done));process.kill(-server.pid,"SIGTERM");await stopped;
    env.DIAL_POLL_PHASE="after-restart";
    server=spawn("pnpm",["exec","wrangler","dev","--local","--persist-to",state,"--config",config,"--ip","127.0.0.1","--port",String(port),"--inspector-port",String(inspector)],{env,stdio:"pipe",detached:true});
    server.stdout.on("data",chunk=>{output+=chunk;});server.stderr.on("data",chunk=>{output+=chunk;});
    for(let attempt=0;;attempt++){if(server.exitCode!==null||attempt>480)throw new Error(output.slice(-15000));try{if((await fetch(origin+"/health")).ok)break;}catch{/* starting */}await new Promise(done=>setTimeout(done,125));}
    console.log((await run(["node","tests/booking-wire/feature-journey.mjs",feature])).trim());
  }
  await cleanup();
}

test("Native Google and Microsoft calendar lifecycles and Base SendGrid outbox preserve request-only scheduling", async t => { await wireJourney(t); await wireJourney(t, "microsoft"); });
contract(["AUTH-001", "NOTIFY-009"], "saved calendar correspondence and scoped invitation actions on Google and Microsoft", async t => {
  await wireJourney(t, "calendar-correspondence-google");
  await wireJourney(t, "calendar-correspondence-microsoft");
});
contract(["EVENT-009", "POLL-001"], "poll confirmation rechecks availability, releases holds and invites each participant once", t => wireJourney(t, "guests"));
test("host reschedule requests preserve stored answers and guests through released and held invitee picks", t => wireJourney(t, "reschedule-request-context"));
test("EVENT-008/PAY-007 approval requests authorize shown terms and confirm only after host approval and signed capture", t => wireJourney(t, "approval"));
test("approval creates one Google Meet conference only after the owner decides and never on decline or expiry", t => wireJourney(t, "approval-meet"));
test("an approved request link stops opening the booking once its manage link is replaced or expires", t => wireJourney(t, "approval-access"));

test("signed webhooks deliver native facts once, retry for 24 hours and stop after deletion or erasure", t => wireJourney(t, "webhooks"));
test("configured booking analytics uploads click-only conversions once and honors revoked or erased authority", t => wireJourney(t, "analytics"));
test("booking analytics emits configured events once and stays silent without tags at desktop and mobile", t => runAxe(t, "tests/booking-axe/analytics.mjs"));

test("unanswered poll reminders follow explicit durable offsets and stop at every terminal transition", t => wireJourney(t, "poll-reminders"));

test("Spanish built-in confirmation preserves saved language, local times, authority and frozen retry content", t => wireJourney(t, "confirmation-locale"));

test("Google owned outage duplicates recover only for a current authorized booking and verified provider pair", t => wireJourney(t, "google-duplicate-recovery"));

contract("AGENT-002", "hosts approve and email only selected request times and the booked link releases unused holds", t => wireJourney(t, "request-offer"));
contract("AGENT-003", "time offers follow up twice and stop after booking, decline or expiry", t => wireJourney(t, "offer-follow-up"));

contract("TEAM-001", "independent calendar-free hosts publish in their own zone and only block their own offers", t => wireJourney(t, "calendar-free-hosts"));

contract("TEAM-003", "round-robin public booking assigns a free host for the selected duration without double-booking", t => wireJourney(t, "round-robin"));

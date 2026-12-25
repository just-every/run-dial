import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { evidencePath } from "../../scripts/evidence-path.mjs";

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

/** Runs one named journey against a fresh Worker and store. The journeys share fixed ports, so each
 * `tests/booking-wire*.test.mjs` file runs its own one after another and CI gives each file its own shard. */
export async function wireJourney(t, feature) {
  const state = await mkdtemp(resolve(tmpdir(), "dial-booking-wire-"));
  const [port, inspector, receiver] = feature === "webhooks" ? await webhookPorts() : [15754, 15755, 15756];
  const origin = `http://127.0.0.1:${port}`, config = "tests/booking-wire/worker.wrangler.toml";
  const env = { ...process.env, CI: "1", DIAL_REVIEW_ORIGIN: origin, DIAL_WEBHOOK_RECEIVER_PORT: String(receiver), ...(feature==="poll-reminders"?{DIAL_POLL_PHASE:"before-restart",DIAL_POLL_RESTART_STATE:resolve(state,"poll-restart.json")}: {}) };
  let server, nativeRuntime, output = "";
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    if (server?.exitCode === null) { const stopped = new Promise(done => server.once("exit", done)); try { process.kill(-server.pid, "SIGTERM"); } catch { server.kill("SIGTERM"); } await stopped; }
    await nativeRuntime?.dispose();
    // C.1 keeps captured Worker evidence free of generated manage capability URLs.
    await writeFile(evidencePath("booking-wire-worker.log"), output.replace(/\/manage\/(?:invite\/)?[^/?\s"'<>]+/gu, "/manage/[redacted]")); await rm(state, { recursive: true, force: true });
  };
  t.after(cleanup);
  const run = args => new Promise((done, reject) => {
    const child = spawn(args[0], args.slice(1), { env, stdio: "pipe" }); let log = "";
    child.stdout.on("data", chunk => { log += chunk; }); child.stderr.on("data", chunk => { log += chunk; });
    child.on("error", reject); child.on("exit", code => code === 0 ? done(log) : reject(new Error(log)));
  });
  // `wrangler dev` puts a proxy in front of the Worker. A POST the proxy sends on a pooled connection as the Worker
  // closes it, after five idle seconds, answers 500 without reaching Dial. The native runtime has no such proxy.
  const native = ["webhooks", "confirmation-locale", "google-duplicate-recovery", "approval", "approval-meet", "approval-access"].includes(feature);
  if (!native) await run(["pnpm", "exec", "wrangler", "d1", "migrations", "apply", "dial-booking-wire-test", "--local", "--persist-to", state, "--config", config]);
  const microsoft = ["microsoft", "calendar-correspondence-microsoft"].includes(feature) ? ["--var", "CALENDAR_PROVIDER:microsoft", "--var", "MICROSOFT_OAUTH_CLIENT_ID:synthetic-dial-801-client", "--var", "MICROSOFT_OAUTH_CLIENT_SECRET:synthetic-dial-802-secret"] : [];
  if (native) {
    const { startWebhookRuntime } = await import("./webhook-runtime.mjs");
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

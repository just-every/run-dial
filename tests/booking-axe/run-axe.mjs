import { fixtureVite } from "../native-process/vite.mjs";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { evidencePath } from "../../scripts/evidence-path.mjs";

export async function runAxe(t, journey, { port = 15752, inspectorPort = 15753 } = {}) {
  const state = await mkdtemp(resolve(tmpdir(), "dial-booking-axe-"));
  const origin = `http://127.0.0.1:${port}`;
  const fixture = resolve("tests/booking-axe/worker.wrangler.toml");
  let config = fixture;
  if (port !== 15752) {
    config = resolve(state, "wrangler.toml");
    const source = await readFile(fixture, "utf8");
    await writeFile(config, source
      .replace(/^APP_URL = ".*"$/m, `APP_URL = "${origin}"`)
      .replace(/^(main|directory|migrations_dir) = "([^"]+)"$/gm,
        (_, key, relativePath) => `${key} = ${JSON.stringify(resolve(dirname(fixture), relativePath))}`));
  }
  const env = { ...process.env, CI: "1", DIAL_WRANGLER_CONFIG_PATH: config, DIAL_PERSIST_STATE_DIR: state, DIAL_INSPECTOR_PORT: String(inspectorPort), DIAL_REVIEW_ORIGIN: origin, DIAL_APPROVAL_SCREENS:evidencePath("approval-screens"), DIAL_MONEY_SCREENS:evidencePath("money-screens") };
  // This rig exercises the production Worker with provider adapters, not the
  // local dev identity entry. Inherited rer launch bindings would replace the
  // configured review entry in Vite and silently remove its calendar fixtures.
  delete env.RER_DEV_KEY;
  delete env.RER_DEV_IDENTITY;
  delete env.RER_DEV_ORIGIN;
  let server, output = "";
  t.after(async () => {
    if (server?.exitCode === null) {
      const stopped = new Promise(done => server.once("exit", done));
      try { process.kill(-server.pid, "SIGTERM"); } catch { server.kill("SIGTERM"); }
      await stopped;
    }
    await writeFile(evidencePath("booking-axe-worker.log"), output);
    await rm(state, { recursive: true, force: true });
  });
  const run = args => new Promise((done, reject) => {
    const child = spawn(args[0], args.slice(1), { env, stdio: "pipe" }); let log = "";
    child.stdout.on("data", chunk => { log += chunk; }); child.stderr.on("data", chunk => { log += chunk; });
    child.on("error", reject); child.on("exit", code => code === 0 ? done(log) : reject(new Error(log.replace(/\/manage\/(?:invite\/)?[^/?\s"'<>]+/gu, "/manage/[redacted]"))));
  });
  await run(["pnpm", "exec", "wrangler", "d1", "migrations", "apply", "dial-booking-axe-test", "--local", "--persist-to", state, "--config", config]);
  server = spawn("pnpm", [...fixtureVite, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { env, stdio: "pipe", detached: true });
  server.stdout.on("data", chunk => { output += chunk; }); server.stderr.on("data", chunk => { output += chunk; });
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null || attempt > 480) throw new Error(output.slice(-15000));
    try { if ((await fetch(origin + "/health")).ok) break; } catch { /* starting */ }
    await new Promise(done => setTimeout(done, 125));
  }
  console.log((await run(["node", journey ?? (process.env.DIAL_ACCEPTANCE_CAPACITY ? "scripts/verify-acceptance-capacity.mjs" : process.env.DIAL_ACCEPTANCE_AUDIT ? "scripts/verify-acceptance-audit.mjs" : "scripts/verify-booking-axe.mjs")])).trim());
}


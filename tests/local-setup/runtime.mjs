import { setTimeout as delay } from "node:timers/promises";
import { waitForServerLoad } from "./resource-wait.mjs";
import { rerEntry, rerArguments } from '../rer-command.mjs';
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnOwned } from "../native-process/lifecycle.mjs";
import { startupDiagnostic } from "./startup-diagnostics.mjs";
import { commandDiagnostic } from "./command-diagnostics.mjs";

const root = new URL("../../", import.meta.url).pathname;
export async function freshCopy() {
  const directory = await mkdtemp(join(tmpdir(), "dial-local-setup-"));
  execFileSync("git", ["clone", "--quiet", "--no-hardlinks", "--", root, directory], { stdio: "pipe" });
  return directory;
}
export function environment() {
  // Mark this finite server journey for Base admission and cleanup accounting.
  const env = { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_INCLUDE_PROCESS_ENV: "false", DIAL_INSPECTOR_PORT: "15751", RER_SERVER_JOURNEY: "1" };
  for (const key of Object.keys(env)) if (/^(DIAL_(DEV_|WRANGLER_CONFIG|PERSIST_)|SESSION_SECRET|SETUP_TOKEN|OWNER_EMAIL|AUTH_|MAIL_|RESEND_|GOOGLE_|CALENDAR_)/.test(key)) delete env[key];
  delete env.RER_LOCAL_OPERATION;
  return env;
}
let installerStore;
function installerEnvironment() {
  if (!installerStore) {
    // pnpm selects a different default store when a fresh fixture is on a
    // different filesystem. Reuse the store populated by the frozen CI
    // install while letting rer perform its own frozen install in the clone.
    try {
      installerStore = execFileSync("pnpm", ["store", "path"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      assert.ok(isAbsolute(installerStore) && !installerStore.includes("\n"));
    } catch {
      installerStore = undefined;
      throw new Error("Could not resolve the prepared pnpm store for the installer journey.");
    }
  }
  return { ...environment(), CLOUDFLARE_CF_FETCH_ENABLED: "false", npm_config_store_dir: installerStore };
}
export async function runRer(directory, args, { expected = 0, timeout = 180_000 } = {}) {
  let stdout = "", stderr = "";
  const verb = args[0], label = `rer ${verb}`;
  const owned = spawnOwned(process.execPath, rerArguments([rerEntry, ...args, "--json"]), { cwd: directory, env: installerEnvironment() }, { label });
  owned.child.stdout.on("data", chunk => { stdout += chunk; });
  owned.child.stderr.on("data", chunk => { stderr += chunk; });
  try {
    try { await owned.waitForClose(timeout); } catch (error) { if (expected === 0) throw error; }
    assert.equal(owned.state.code, expected, `${label} exit status`);
    return stdout;
  } catch (error) {
    throw new Error(`Native ${label} failure: ${JSON.stringify(commandDiagnostic(stdout + "\n" + stderr, verb, owned.state.code))}`, { cause: error });
  } finally { await owned.stop(); }
}
// Local owner journeys use the one-click dev identity.
export async function start(directory, command, origin, flags = []) {
  const env = installerEnvironment(), deadline = Date.now() + 20 * 60_000;
  for (;;) {
    await waitForServerLoad(env, deadline);
    try { return await startAdmitted(directory, command, origin, flags, env); }
    catch (error) {
      if (error.startupReason !== "machine_load" || Date.now() + 60_000 >= deadline) throw error;
      console.log("Waiting one minute for the configured native server load admission.");
      await delay(60_000);
    }
  }
}
async function startAdmitted(directory, command, origin, flags, env) {
  let stdout = "", stderr = "";
  const owned = spawnOwned(process.execPath, rerArguments([rerEntry, command, ...flags, "--foreground", "--json"]), { cwd: directory, env }, { label: `rer ${command}` });
  owned.child.stdout.on("data", chunk => { stdout += chunk; });
  owned.child.stderr.on("data", chunk => { stderr += chunk; });
  try {
    for (let attempt = 0; attempt < 2400; attempt++) {
      owned.assertRunning();
      // The CLI proves health and the owner entry before announcing readiness.
      // Wait for both before our health request to avoid pre-readiness quota use.
      for (const line of stdout.split(/\r?\n/)) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.version !== 1 || event.verb !== command || event.event !== "ready" || event.url !== origin
            || !event.openUrl || !event.signedInAs) continue;
        try {
          if ((await fetch(origin + "/health")).ok) return { owned, openUrl: event.openUrl, signedInAs: event.signedInAs };
        } catch { /* native Worker startup */ }
      }
      await new Promise(done => setTimeout(done, 125));
    }
    throw new Error(`rer ${command} did not become ready`);
  } catch (error) {
    await owned.stop();
    const diagnostic = startupDiagnostic(stdout + "\n" + stderr, command, owned.state.code);
    const failure = new Error(`${error.message}; native startup: ${JSON.stringify(diagnostic)}`, { cause: error });
    failure.startupReason = diagnostic.reason;
    throw failure;
  }
}
export async function variables(directory) {
  return Object.fromEntries((await readFile(join(directory, ".dev.vars"), "utf8")).trim().split("\n").map(line => { const at = line.indexOf("="); return [line.slice(0, at), line.slice(at + 1)]; }));
}
export async function removeCopy(directory) { await rm(directory, { recursive: true, force: true }); }

export async function assertPrivateBuild(directory, values) {
  const files = await readdir(join(directory, "dist"), { recursive: true, withFileTypes: true });
  for (const file of files.filter(file => file.isFile())) {
    assert.notEqual(file.name, ".dev.vars", "build does not emit a credential file");
    const bytes = await readFile(join(file.parentPath, file.name));
    for (const key of ["SESSION_SECRET", "SETUP_TOKEN"]) {
      if (values[key]) assert.equal(bytes.includes(Buffer.from(values[key])), false, "build excludes local credentials");
    }
  }
}

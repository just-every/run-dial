import { readFile, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { fixtureVite } from "./native-process/vite.mjs";
import { spawn } from "node:child_process";
import { basename, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { projectViteBinary } from "@runeditrun/rer/internal/onboarding/project-vite.mjs";

let activeChild;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => activeChild?.kill(signal));

const port = process.env.DIAL_PORT ?? "8787";
const requestedConfig = process.env.DIAL_WRANGLER_CONFIG_PATH ?? "wrangler.toml";
// Wrangler resolves .dev.vars beside its config. Keep both inside an explicit
// isolated variables directory instead of silently reading the checkout's file.
const wranglerConfig = process.env.DIAL_DEV_VARS_DIR
  ? resolve(process.env.DIAL_DEV_VARS_DIR, basename(requestedConfig)) : requestedConfig;
const childEnvironment = { ...process.env, CI: "1", DIAL_WRANGLER_CONFIG_PATH: wranglerConfig, ...(process.env.DIAL_DEV_ENV ? { CLOUDFLARE_ENV: process.env.DIAL_DEV_ENV } : {}) };

await run("pnpm", ["runtime:config"], { ...childEnvironment, DIAL_WRANGLER_CONFIG_PATH: requestedConfig });
if (wranglerConfig !== requestedConfig) await run("pnpm", ["runtime:config"]);
await run("node", ["tests/runtime-vars.mjs"]);
// Test mail lives at a paid-edge adapter, never in the product's dev runtime.
if (!process.env.RER_DEV_ORIGIN) {
  const source = (await readFile(wranglerConfig, "utf8")).replace(/^main = .+$/m, `main = ${JSON.stringify(resolve("tests/mail-runtime.worker.ts"))}`);
  // Producers stay so code that enqueues still works; the real queue consumer does not start unless
  // DIAL_TEST_QUEUE_CONSUMERS=1, because a job a test leaves on the queue is then delivered mid-test (gr-base-215).
  await writeFile(wranglerConfig, process.env.DIAL_TEST_QUEUE_CONSUMERS === "1" ? source : source.replace(/^\[\[queues\.consumers\]\]\n(?:(?!\[).*\n)*/gm, ""));
}
const migrationArguments = ["exec", "wrangler", "d1", "migrations", "apply", "dial-local", "--local"];
if (process.env.DIAL_PERSIST_STATE_DIR) migrationArguments.push("--persist-to", process.env.DIAL_PERSIST_STATE_DIR);
migrationArguments.push("--config", requestedConfig);
await run("pnpm", migrationArguments);

const vite = spawn(process.execPath, [projectViteBinary(process.cwd()), ...fixtureVite.slice(2), "--host", "127.0.0.1", "--port", port, "--strictPort"], { stdio: ["inherit", "pipe", "inherit"], env: childEnvironment });
activeChild = vite;
const exited = once(vite, "exit");
const origin = `http://127.0.0.1:${port}`;
try {
  await waitForListener(vite, exited, origin);
  await waitForWorker(vite, origin);
} catch (error) {
  vite.kill("SIGTERM");
  await exited.catch(() => {});
  throw error;
}
process.send?.("ready");
console.log("Local D1 is migrated and ready.");
const [result] = await exited;
process.exitCode = result ?? 1;

function run(command, args, env = childEnvironment) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env });
    activeChild = child;
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} exited with ${code}`))));
  });
}

async function waitForListener(child, exited, origin) {
  const listening = Promise.withResolvers();
  let pending = "";
  const onOutput = (chunk) => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    if (lines.some(line => stripVTControlCharacters(line).trim() === `➜  Local:   ${origin}/`)) listening.resolve();
  };
  child.stdout.pipe(process.stdout, { end: false });
  child.stdout.on("data", onOutput);
  const deadline = AbortSignal.timeout(60_000);
  try {
    await Promise.race([
      listening.promise,
      exited.then(() => { throw new Error("Vite exited before it bound the fixture listener"); }),
      once(deadline, "abort").then(() => { throw new Error("Vite did not bind the fixture listener within 60 seconds"); }),
    ]);
  } finally {
    child.stdout.off("data", onOutput);
  }
}

async function waitForWorker(child, origin) {
  const deadline = AbortSignal.timeout(60_000);
  let last = "no response";
  while (!deadline.aborted) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Vite exited before the fixture Worker became healthy");
    try {
      // The real endpoint gives Queue health up to twelve seconds to settle.
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]) });
      await response.body?.cancel();
      if (response.ok) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.name === "TimeoutError" ? "probe timed out" : "connection failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 125));
  }
  throw new Error(`The bound fixture Worker did not become healthy within 60 seconds (${last})`);
}

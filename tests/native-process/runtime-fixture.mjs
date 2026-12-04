import { once } from "node:events";
import { spawnOwned } from "./lifecycle.mjs";

const cwd = new URL("../../", import.meta.url);

export function startRuntimeFixture(env, { signal, label, onOutput, onPhase }) {
  const owned = spawnOwned(process.execPath, ["tests/runtime-server.mjs"], { cwd, env }, { label, onOutput, onPhase, supervised: true, ipc: true });
  return { owned, ready: waitForRuntime(owned, signal, label) };
}

async function waitForRuntime(owned, signal, label) {
  const finished = new AbortController();
  // The supervisor probes health after migration and bind. The outer deadline
  // also allows time for Wrangler to apply the full ledger in a cold fixture.
  const deadline = AbortSignal.timeout(180_000);
  try {
    const [message] = await Promise.race([
      once(owned.child, "message", { signal: AbortSignal.any([signal, deadline, finished.signal]) }),
      owned.exited.then(() => owned.assertRunning()),
    ]);
    owned.assertRunning();
    if (message !== "ready") throw new Error(`${label}: unexpected readiness message`);
  } catch (error) {
    if (deadline.aborted) throw new Error(`${label}: fixture preparation and startup exceeded 180 seconds`, { cause: error });
    throw error;
  } finally {
    finished.abort();
  }
}

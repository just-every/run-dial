import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { evidencePath } from "../scripts/evidence-path.mjs";
import { contract } from "./contract.mjs";

// One ordered lifecycle through public doors, with rer's scheduler (the Cron schedule `rer dev` runs) as the only trigger
// of reminders, retries, connection alerts and calendar sync. scripts/verify-lifecycle-journey.mjs names every step.
async function runLifecycle() {
  const child = spawn(process.execPath, ["scripts/verify-lifecycle-journey.mjs"], { cwd: new URL("../", import.meta.url), env: { ...process.env, DIAL_EVIDENCE_FILE: evidencePath("lifecycle-journey.json") }, stdio: "pipe" });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { output += chunk; });
  const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); });
  assert.equal(code, 0, output.slice(-12000));
}

contract(["NOTIFY-003", "CAL-006"], "the real scheduler handles booking changes, reminders, calendar channel renewal and outage recovery", runLifecycle);

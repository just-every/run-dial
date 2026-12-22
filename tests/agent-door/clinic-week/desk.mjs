// The clinic's desk: one Dial, the agent's door, the public pages, the mailbox and a clock that moves.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { errorCode } from "../../../modules/agent-door/conformance/protocol.mjs";
import { reportRuntime } from "../report-runtime.mjs";

/** Run this script again under a clock that Dial, its database and the script all read. */
export function movingClock() {
  if (process.env.WEEK_CLOCK) return;
  const scratch = mkdtempSync(join(tmpdir(), "clinic-three-")), clock = join(scratch, "clock"), library = join(scratch, "clock.so");
  writeFileSync(clock, Buffer.alloc(8));
  execFileSync("cc", ["-shared", "-fPIC", "-O2", "-o", library, fileURLToPath(new URL("../week-of-calls/clock.c", import.meta.url))]);
  const { status } = spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, WEEK_CLOCK: clock, LD_PRELOAD: library } });
  rmSync(scratch, { recursive: true });
  process.exit(status ?? 1);
}

const scopes = new Map(JSON.parse(readFileSync("agent-surface.json", "utf8")).tools.map(tool => [tool.name, tool.scope]));

export async function openDesk(traceFile) {
  if (traceFile) writeFileSync(traceFile, "");
  const trace = row => { if (traceFile) appendFileSync(traceFile, JSON.stringify({ at: new Date().toISOString(), ...row }) + "\n"); };
  const say = text => { console.log(text); trace({ happened: text }); };
  const mail = [], refused = [];
  const runtime = await reportRuntime({ async interceptMail(request) {
    const { personalizations, subject, content, attachments = [] } = await request.json();
    const text = content.find(part => part.type === "text/plain")?.value ?? "", html = content.find(part => part.type === "text/html")?.value ?? "";
    const calendar = attachments.map(file => Buffer.from(file.content, "base64").toString("utf8").replace(/\r\n /g, "")).join("\n");
    mail.push({ at: new Date().toISOString(), to: personalizations[0].to[0].email, subject, text, html, calendar });
    trace({ mail: { to: personalizations[0].to[0].email, subject, text, calendar } });
  } });
  runtime.release();

  const setClock = (instant, happened) => {
    const shift = Buffer.alloc(8), file = openSync(process.env.WEEK_CLOCK, "r+");
    shift.writeBigInt64LE(readFileSync(process.env.WEEK_CLOCK).readBigInt64LE() + BigInt(Math.round((Date.parse(instant) - Date.now()) / 1000)));
    writeSync(file, shift);
    closeSync(file);
    say(`${instant}  ${happened}`);
  };
  /** Let everything that is due go out. */
  const settle = async () => {
    const due = "SELECT count(*) AS n FROM delivery_outbox WHERE state IN ('pending','processing') AND next_attempt_at<=?";
    for (let wait = 0; wait < 120; wait++) {
      await runtime.scheduled();
      if (!await runtime.db.prepare(due).bind(new Date().toISOString()).first("n")) return;
      await delay(250);
    }
    assert.fail("due mail never went out");
  };

  const call = async (tool, args = {}) => {
    const full = `dial.${tool}`, answer = await runtime.privateTool(full, args, scopes.get(full)), value = answer.result?.structuredContent;
    const error = value === undefined || answer.result.isError ? errorCode(answer) ?? String(answer.status) : undefined;
    if (error) refused.push(`${full} ${error}`);
    const why = answer.result?._meta?.["com.runeditrun/error"];
    trace({ tool: full, args: args.files ? { files: args.files.length } : args, ...(error ? { error, why: why ?? answer.result ?? answer.body } : { answer: value }) });
    return { value, error, why, answer };
  };
  const ok = async (tool, args = {}) => {
    const { value, error, why } = await call(tool, args);
    assert.ok(!error, `${tool} ${args.files ? "" : JSON.stringify(args)}: ${error} ${JSON.stringify(why)?.slice(0, 900)}`);
    return value;
  };
  const write = (tool, args) => ok(tool, { ...args, idempotency_key: randomUUID() });

  let visitors = 0;
  const web = async (path, body) => {
    const response = await runtime.request(`${runtime.origin}/${path}`, body === undefined ? { redirect: "manual" } : { method: "POST", body: JSON.stringify(body),
      headers: { Origin: runtime.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${++visitors % 250}` } });
    const type = response.headers.get("content-type") ?? "";
    return { status: response.status, body: type.includes("json") ? await response.json() : await response.text() };
  };
  /** A customer picks a time on a page and confirms it. page is "handle/slug". */
  const book = async (page, name, startAt, zone) => {
    const choice = { startAt, inviteeTimezone: zone }, selected = await web(`api/public/book/${page}/selection`, choice);
    if (selected.status >= 300) return selected;
    const answer = await web(`api/public/book/${page}/confirm`, { ...choice, nonce: selected.body.nonce, name, email: address(name), answers: {} });
    trace({ customer: name, page, startAt, status: answer.status, body: answer.body });
    return answer;
  };
  const letters = name => mail.filter(message => message.to === address(name));
  return { runtime, mail, refused, say, trace, setClock, settle, call, ok, write, web, book, letters };
}

export const address = name => `${name.toLowerCase()}@example.invalid`;
export const manageToken = url => new URL(url).pathname.split("/").at(-1);

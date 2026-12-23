import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { contract } from "../contract.mjs";
import { eventInput } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const asking = () => ({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, { id: "live", class: "live", do: "approval", approver: ["sponsor"], wait: "P30D" }] });

contract(["NOTIFY-001", "AGENT-001"], "requests that wait for a yes reach the owner in one mail with their links, and nobody else; a settled one is left out", async () => {
  const mail = [], r = await reportRuntime({ movableClock: true, async interceptMail(request) {
    const { personalizations, subject, content } = await request.json();
    mail.push({ to: personalizations[0].to[0].email, subject, text: content.find(part => part.type === "text/plain").value });
  } });
  r.release();
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, { ...args, idempotency_key: randomUUID() }, "dial:write");
  const ok = async (...given) => { const answer = await call(...given); assert.ok(!errorCode(answer), JSON.stringify(answer.result ?? answer)); return answer.result.structuredContent; };
  const ask = async id => { const approval = (await call("event.publish", { id })).result._meta["com.runeditrun/approval"]; assert.ok(approval); return approval; };
  const later = async minutes => { await r.moveClock(minutes * 60_000); for (let i = 0; i < 8; i++) { await r.scheduled(); await delay(150); } };
  const asked = () => mail.filter(({ subject }) => /for your yes/.test(subject));
  try {
    const person = (handle, name) => ({ handle, name, timezone: "Europe/London", title: "Physiotherapist", biography: "Sports injuries.", focusAreas: [], socialProof: [] });
    await ok("profile.save", person("tess", "Tess Marlow"));
    await ok("people.add", { ...person("owen", "Owen Lane"), noticeEmail: "owen@example.invalid" });
    const events = [];
    for (const slug of ["one", "two", "three", "four"]) events.push((await ok("event.create", { ...eventInput(slug), person: "owen" })).id);
    await ok("delivery.check");

    await r.adopt(asking());
    const [first, second, third] = [await ask(events[0]), await ask(events[1]), await ask(events[2])];
    const { approval: { revision, summary_sha256 } } = await (await r.api(`/agents/api/approvals/${third.id}`)).json();
    assert.equal((await r.api(`/agents/api/approvals/${third.id}/reject`, { method: "POST", body: JSON.stringify({ revision, summary_sha256 }) })).status, 200);
    await later(0);
    assert.equal(asked().length, 0, "the requests of one job are gathered first");
    await later(3);
    assert.deepEqual(asked().map(({ to, subject }) => [to, subject]), [[r.email, "2 requests wait for your yes"]], "one mail, to the owner alone");
    const [{ text }] = asked();
    assert.ok(text.includes(first.url) && text.includes(second.url) && !text.includes(third.url), text);

    // One mail asks once. The next request is mailed too, but not on the heels of the last.
    await ask(events[3]);
    await later(6);
    assert.equal(asked().length, 1);
    await later(16);
    assert.deepEqual(asked().map(({ to, subject }) => [to, subject]).slice(1), [[r.email, "A request waits for your yes"]]);
  } finally { await r.close(); }
});

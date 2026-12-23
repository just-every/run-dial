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

    // The owner says yes to what clients would see, pay and be sent, and to nothing that changed since.
    const id = events[0], shown = async asked => (await (await r.api(`/agents/api/approvals/${asked.id}`)).json()).approval;
    const answer = async asked => { const { revision, summary_sha256 } = await shown(asked); return (await (await r.api(`/agents/api/approvals/${asked.id}/approve`, { method: "POST", body: JSON.stringify({ revision, summary_sha256 }) })).json()).approval; };
    const plain = await ask(id), items = (await shown(plain)).summary.items;
    assert.ok(items.includes("Place: Meeting link (meet.example.invalid)"), items.join());
    assert.ok(!items.some(item => /fee|Deposit|Sells|After booking|^Own/.test(item)), "only what is set is stated");
    const words = await ok("payments.price_set", { id, price: { amountCents: 9000, durationPrices: [] } }).then(() => r.privateTool("dial.event.get_correspondence", { id }, "dial:read")).then(given => given.result.structuredContent);
    const product = { kind: "package", name: "Five visits", sessions: 5, amountCents: 40000, validityDays: 365 };
    const terms = { deposit: { kind: "percent", percent: 20 }, balanceDueHours: 24, freeWindowHours: 48, lateCancelFeeCents: 1500, noShowFeeCents: 3000 };
    const details = eventInput("one");
    delete details.availability; delete details.alternativeRequestsEnabled;
    const inEuros = async () => {
      const { fingerprint } = await (await r.api("/api/app/payments/currency?to=EUR")).json();
      const saved = await r.api("/api/app/payments/currency", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currency: "EUR", fingerprint }) });
      assert.equal(saved.status, 200, await saved.text());
    };
    for (const [change, line] of [
      [() => ok("payments.terms_set", { id, terms }), "Deposit: 20%, the rest 24 hours before the visit|Free cancellation: until 48 hours before the visit|Late cancellation fee: $15.00 USD|No-show fee: $30.00 USD"],
      [() => ok("entitlements.product_define", { id, product }), "Sells a package: Five visits, 5 sessions for $400.00 USD, valid 365 days"],
      [() => ok("event.save_correspondence", { id, correspondence: { ...words, templates: { ...words.templates, confirmationBody: "Bring a towel." } } }), "Own confirmation body: Bring a towel."],
      [() => ok("event.update_details", { id, details: { ...details, postBookingRedirect: { url: "https://thanks.example.invalid/a", fields: ["name", "email"] } } }), "After booking, opens thanks.example.invalid and sends it: name, email"],
      [inEuros, "Price: €90.00|Late cancellation fee: €15.00|No-show fee: €30.00|Sells a package: Five visits, 5 sessions for €400.00, valid 365 days"],
    ]) {
      const before = await ask(id); await change();
      const settled = await answer(before);
      assert.deepEqual([settled.state, settled.code], ["refused", "approval_evidence_changed"], line);
      const stated = (await shown(await ask(id))).summary.items;
      for (const part of line.split("|")) assert.ok(stated.includes(part), `${part} in ${stated.join(" / ")}`);
    }
    assert.equal((await answer(await ask(id))).state, "executed");
  } finally { await r.close(); }
});

import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { write } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10) + "T12:00:00.000Z";

contract("NOTIFY-005", "the managed mail service is told that mail answers its recipient only when the recipient set it off", async () => {
  const relay = "https://relay.example.invalid/send", sent = [];
  const r = await reportRuntime({ bindings: { MAIL_PROVIDER: "rer", MAIL_RELAY_URL: relay }, outbound(request) {
    if (request.url !== relay) return undefined;
    return request.clone().json().then(body => {
      sent.push(body);
      return Response.json({ accepted: true }, { status: 202 });
    });
  } });
  const ok = async (name, args, scope = "write") => {
    const answer = await r.privateTool("dial." + name, args, "dial:" + scope);
    assert.ok(answer.result?.structuredContent, name + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  const kinds = async (to, subject) => {
    for (let wait = 0; wait < 80; wait++) {
      const found = sent.filter(body => [body.to].flat().includes(to) && body.subject.startsWith(subject));
      if (found.length) return found.map(body => body.kind);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.fail(`no ${subject} to ${to}`);
  };
  try {
    await ok("profile.save", write(profile));
    const event = await ok("event.create", write(eventInput("kinds")));
    await ok("event.replace_availability", write({ id: event.id, windows: eventInput().availability }));
    await ok("event.publish", write({ id: event.id }));
    await r.release();

    // The visitor books on the page, then cancels with their own link.
    const post = async (path, body) => {
      const response = await r.request(r.origin + path, { method: "POST", body: JSON.stringify(body),
        headers: { Origin: r.origin, "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.46" } });
      if (!response.ok) assert.fail(`${path} HTTP ${response.status}: ${await response.text()}`);
      return response.json();
    };
    const page = `/api/public/book/${profile.handle}/${event.slug}`, choice = { startAt: day(21), inviteeTimezone: "UTC" };
    const { nonce } = await post(page + "/selection", choice);
    const visitor = await post(page + "/confirm", { ...choice, nonce, answers: {}, name: "Vera", email: "vera@example.invalid" });
    assert.deepEqual(await kinds("vera@example.invalid", "Confirmed"), ["transactional"]);
    const manage = `/api/public/manage/${visitor.manageUrl.split("/").at(-1)}`;
    // This service sets no Reply-To, so what she writes to the host says where to answer her.
    assert.deepEqual(await post(`${manage}/contact-host`, { idempotencyKey: "vera-asks-for-friday", message: "Is Friday possible?" }), { sent: true });
    const wrote = () => sent.find(body => body.subject.startsWith("Message about"));
    for (let wait = 0; wait < 80 && !wrote(); wait++) await new Promise(resolve => setTimeout(resolve, 250));
    assert.ok(wrote().text.includes("Is Friday possible?") && wrote().text.trimEnd().endsWith("vera@example.invalid."), wrote().text);
    assert.equal((await (await r.request(r.origin + manage)).json()).hostMessage?.state, "sent", "a return visit shows that it went out");
    await post(`${manage}/cancel`, {});
    assert.deepEqual(await kinds("vera@example.invalid", "Booking cancelled"), ["transactional"]);

    // An agent's booking is not something that its invitee did, and the host's copy answers nobody.
    await ok("bookings.create", write({ eventTypeId: event.id, startAt: day(22), inviteeTimezone: "UTC", name: "Abe", email: "abe@example.invalid", answers: {} }), "book");
    assert.deepEqual(await kinds("abe@example.invalid", "Confirmed"), [undefined]);
    const others = sent.filter(body => !body.to.includes("vera@example.invalid"));
    assert.ok(others.length > 1 && others.every(body => body.kind === undefined));
  } finally { await r.close(); }
});

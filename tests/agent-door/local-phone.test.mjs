import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { contract } from "../contract.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract(["EVENT-003", "EVENT-004", "AGENT-001"], "a client books with the number as their country writes it, and a refusal names the field and how to mend it", async () => {
  const runtime = await reportRuntime();
  const mobile = { key: "q_mobile_number_key", kind: "phone", label: "Mobile", required: true, options: [] };
  let hour = 0, caller = 1;
  const slot = () => ({ startAt: new Date(Math.floor(Date.now() / 86400000 + 5) * 86400000 + hour++ * 3600000).toISOString(), inviteeTimezone: "UTC" });
  const owner = async (path, body, method = "POST") => {
    const response = await runtime.api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.ok(response.ok, `${path} HTTP ${response.status}`);
    return response.json();
  };
  const visit = (path, body) => runtime.request(runtime.origin + path, { method: "POST", body: JSON.stringify(body),
    headers: { Origin: runtime.origin, "Content-Type": "application/json", "CF-Connecting-IP": `192.0.2.${caller++}` } });
  const agent = async (name, args, scope) => {
    const { result } = await runtime.tool(name, { ...args, idempotency_key: randomUUID() }, scope);
    return result.structuredContent ?? JSON.parse(result.content[0].text);
  };
  try {
    const zone = timezone => owner("/api/app/profile", { ...profile, timezone }, "PATCH");
    const read = async () => { const { country, from, example } = (await owner("/api/app/profile", undefined, "GET")).phoneNumbers; return [country, from, example]; };
    await zone("Australia/Hobart");
    const publish = async input => { const event = await owner("/api/app/event-types", input); await owner(`/api/app/event-types/${event.id}/publish`, {}); return event; };
    const event = await publish({ ...eventInput("first-visit"), questions: [mobile] });
    await publish({ ...eventInput("call-back"), locationType: "invitee_phone", locationLabel: "We call you", locationValue: "" });
    const book = async (slug, details) => {
      const base = `/api/public/book/${profile.handle}/${slug}`, chosen = slot();
      const { nonce } = await (await visit(base + "/selection", chosen)).json();
      const response = await visit(base + "/confirm", { nonce, ...chosen, name: "Pat Example", email: "pat@example.invalid", answers: {}, ...details });
      const body = await response.json();
      if (response.status !== 201) return body.error;
      const saved = await owner(`/api/app/bookings/${body.bookingReference}`, undefined, "GET");
      return slug === "call-back" ? saved.locationValue : saved.answers[0].value;
    };
    const visitWith = number => book(event.slug, { answers: { [mobile.key]: number } });

    // The same person's number has one stored form, however they write it.
    assert.deepEqual([await visitWith("0400 555 013"), await visitWith("+61400555013"), await book("call-back", { locationInput: "0400 555 013" })],
      ["+61400555013", "+61400555013", "+61400555013"]);
    const message = "Mobile: enter a phone number such as 0412 345 678, or one starting with + and the country code.";
    const refused = await book(event.slug, { email: "pat", answers: { [mobile.key]: "0400 55" } });
    assert.deepEqual([refused.code, refused.details], ["invalid_answers", ["email", `answers.${mobile.key}`]]);
    const short = await visitWith("0400 55");
    assert.deepEqual([short.code, short.message, short.fields], ["invalid_answers", message, [{ field: `answers.${mobile.key}`, message }]]);
    const byAgent = number => agent("dial.bookings.create", { eventTypeId: event.id, ...slot(), name: "Sam Example", email: "sam@example.invalid", answers: { [mobile.key]: number } }, "dial:book");
    const told = await byAgent("0400 55");
    assert.deepEqual([told.code, told.field, told.message], ["invalid_answers", `answers.${mobile.key}`, message]);
    assert.equal((await byAgent("0400 555 014")).state, "confirmed");

    // Four numbering plans share Berlin's zone, so nothing is guessed until somebody states the country.
    await zone("Europe/Berlin");
    assert.equal((await visitWith("01512 3456789")).code, "invalid_answers");
    const { next } = await byAgent("01512 3456789");
    assert.match(next, /set the business's country with dial\.profile\.save/);
    const saved = await agent("dial.profile.save", { ...profile, timezone: "Europe/Berlin", country: "DE" }, "dial:write");
    assert.equal(saved.country, "DE");
    assert.equal(await visitWith("01512 3456789"), "+4915123456789");
    // A later save that does not mention the country keeps it, and the public profile never shows it.
    await zone("Europe/Berlin");
    assert.deepEqual(await read(), ["DE", "profile", "01512 3456789"]);
    const shown = await runtime.request(`${runtime.origin}/api/public/profiles/${profile.handle}`);
    assert.equal(shown.status, 200);
    assert.doesNotMatch(await shown.text(), /country|phoneNumbers/);

    // An American business, by its zone or on UTC, reads numbers as before.
    await owner("/api/app/profile", { ...profile, timezone: "America/New_York", country: null }, "PATCH");
    assert.deepEqual([await visitWith("(415) 555-0100"), await visitWith("+44 20 7946 0018")], ["+14155550100", "+442079460018"]);
    await zone("UTC");
    assert.deepEqual((await read()).slice(0, 2), ["US", "default"]);
  } finally { await runtime.close(); }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { eventInput } from "./native-owner.mjs";
import { openPolicy } from "./open-policy.mjs";
import { reportRuntime } from "./report-runtime.mjs";

export const zone = "Europe/London", address = name => `${name.toLowerCase()}@example.invalid`;
/** On the hour, `hours` from now, and its date where the practice is. */
export const at = hours => new Date(new Date().setUTCMinutes(0, 0, 0) + hours * 3_600_000).toISOString();
export const dateOf = instant => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(instant));
export const closures = days => ({ blockUsHolidays: false, reopenedHolidays: [], timeOff: days.map(day => ({ startDate: day, endDate: day })) });
/** Everyday work goes at once. What changes a public page or reaches a client waits for the owner. */
export const askingPolicy = () => ({ ...openPolicy(), rules: [...autonomousPolicy().rules,
  ...["live", "external"].map(id => ({ id, class: id, do: "approval", approver: ["sponsor"], wait: "P30D" }))] });
const scopes = { "bookings.create": "dial:book", "bookings.reschedule": "dial:reschedule", "bookings.cancel": "dial:cancel", "clients.stop": "dial:stop" };
const writes = /\.(save|add|create|publish|update|check|replace)/;

/** Pat, who is here first, and Joss, who was added and has an address for their own notices. Every hour can be booked. */
export async function practiceOfTwo(options) {
  const mail = [], r = await reportRuntime({ ...options, async interceptMail(request) {
    const { personalizations, subject, content } = await request.json();
    mail.push({ to: personalizations[0].to[0].email, subject, text: content.find(part => part.type === "text/plain").value });
  } });
  r.release();
  const call = (tool, args = {}) => r.privateTool(`dial.${tool}`, writes.test(tool) || scopes[tool] ? { idempotency_key: randomUUID(), ...args } : args, scopes[tool] ?? (writes.test(tool) ? "dial:write" : "dial:read"));
  const ok = async (tool, args) => {
    const answer = await call(tool, args);
    assert.ok(!errorCode(answer) && answer.result?.structuredContent, `${tool} ${JSON.stringify(answer.result ?? answer.message)}`);
    return answer.result.structuredContent;
  };
  const refused = async (tool, args, code) => {
    const answer = await call(tool, args);
    assert.equal(errorCode(answer), code, `${tool} ${JSON.stringify(answer.result ?? answer.message)}`);
    return answer.result._meta["com.runeditrun/error"];
  };
  /** What the owner reads on a held request. */
  const held = async (tool, args) => {
    const answer = await call(tool, args), approval = answer.result?._meta?.["com.runeditrun/approval"];
    assert.ok(approval, `${tool} waits for the owner: ${JSON.stringify(answer.result ?? answer.message)}`);
    return (await (await r.api(`/agents/api/approvals/${approval.id}`)).json()).approval.summary;
  };
  /** The newest mail to an address whose subject starts so, once it is there. */
  const letter = async (to, subject) => {
    const find = () => mail.findLast(message => message.to === to && message.subject.startsWith(subject));
    for (let tries = 0; tries < 60 && !find(); tries++) { await r.scheduled(); await delay(250); }
    assert.ok(find(), `${subject} to ${to}, among ${JSON.stringify(mail.map(message => [message.to, message.subject]))}`);
    return find();
  };
  const person = (handle, name) => ({ handle, name, timezone: zone, title: "Physiotherapist", biography: "Sports injuries.", focusAreas: [], socialProof: [] });
  /** A published event, with the words the business saved for its mail when given. */
  const publish = async (who, slug, settings = {}, templates) => {
    const { id } = await ok("event.create", { ...eventInput(slug), title: "New patient visit", minimumNoticeMinutes: 0, ...settings, person: who });
    if (templates) {
      const saved = await ok("event.get_correspondence", { id });
      await ok("event.save_correspondence", { id, correspondence: { ...saved, templates: { ...saved.templates, ...templates } } });
    }
    await ok("event.publish", { id });
    return id;
  };
  const booking = (name, startAt, eventTypeId, more = {}) => ({ eventTypeId, startAt, inviteeTimezone: zone, name, email: address(name), answers: {}, ...more });
  const target = ({ id, occurrence }) => ({ id, occurrenceId: occurrence.id });
  try {
    await ok("profile.save", person("pat", "Pat"));
    await ok("people.add", person("joss", "Joss Amin"));
    await ok("profile.save", { ...person("joss", "Joss Amin"), person: "joss", noticeEmail: address("Joss") });
    await ok("delivery.check");
    return { ...r, mail, call, ok, refused, held, letter, publish, booking, target };
  } catch (error) { await r.close(); throw error; }
}

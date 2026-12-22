import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { ERROR, errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { write } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { reportRuntime } from "./report-runtime.mjs";

contract("NOTIFY-009", "a refused message template says what is wrong with each field and which words it takes, so the next try fits", async () => {
  const r = await reportRuntime();
  const call = (name, args, scope = "write") => r.privateTool("dial." + name, args, "dial:" + scope);
  const ok = async (...args) => {
    const answer = await call(...args);
    assert.ok(answer.result?.structuredContent, args[0] + " " + (errorCode(answer) ?? answer.status));
    return answer.result.structuredContent;
  };
  try {
    await ok("profile.save", write(profile));
    const { id } = await ok("event.create", write(eventInput("words")));
    const saved = await ok("event.get_correspondence", { id }, "read");
    const save = templates => call("event.save_correspondence", write({ id, correspondence: { ...saved, templates: { ...saved.templates, ...templates } } }));

    const wrong = await save({ confirmationSubject: "Booked: {event_name}", calendarTitle: "Visit\n{manage link}" });
    assert.equal(errorCode(wrong), "invalid_template");
    const { fields, problems, allowedWords } = wrong.result._meta[ERROR];
    assert.deepEqual([...fields].sort(), ["templates.calendarTitle", "templates.confirmationSubject"]);
    const said = field => problems.filter(row => row.field === "templates." + field).map(row => row.problem).join(" ");
    assert.match(said("confirmationSubject"), /Unknown template variable: event_name/);
    assert.match(said("calendarTitle"), /single line/);
    assert.match(said("calendarTitle"), /\{manage link\} is available in booking emails, not shared calendar invitations/);
    assert.deepEqual(Object.keys(allowedWords).sort(), ["calendarTitle", "confirmationSubject"]);
    assert.ok(allowedWords.confirmationSubject.includes("{event name}") && allowedWords.confirmationSubject.includes("{manage link}"));
    assert.ok(allowedWords.calendarTitle.includes("{event name}") && !allowedWords.calendarTitle.includes("{manage link}"));
    assert.deepEqual(await ok("event.get_correspondence", { id }, "read"), saved);

    // Every word that the refusal lists is one that the check takes.
    const right = await save(Object.fromEntries(Object.entries(allowedWords).map(([key, words]) => [key, words.join(" ")])));
    assert.ok(right.result?.structuredContent, errorCode(right));
    const { templates } = await ok("event.get_correspondence", { id }, "read");
    assert.equal(templates.calendarTitle, allowedWords.calendarTitle.join(" "));
  } finally { await r.close(); }
});

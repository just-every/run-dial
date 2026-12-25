import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { autonomousPolicy } from "../../modules/agent-door/conformance/crypto.mjs";
import { ERROR, errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { write } from "./capacity-fixture.mjs";
import { eventInput, profile } from "./native-owner.mjs";
import { connectStripe, hold, moneyRuntime, pay, twoServices } from "./money-week.mjs";

contract("NOTIFY-009", "a refused message template says what is wrong with each field and which words it takes, and saved words on a paid event keep its sums", async () => {
  const r = await moneyRuntime();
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

    // Own words on a paid event keep the sums and the refund rule, once each. On a free one they gain nothing.
    await connectStripe(r);
    const { colour } = await twoServices(r);
    const words = async event => {
      const own = await ok("event.get_correspondence", { id: event }, "read");
      await ok("event.save_correspondence", write({ id: event, correspondence: { ...own, templates: { ...own.templates, confirmationBody: "See you soon, {invitee first name}.", rescheduleBody: "A new time for {event name}.", cancellationBody: "Your {event name} is off." } } }));
    };
    await words(colour.id);
    const letter = async (email, opening) => {
      const found = () => r.mails.find(mail => mail.personalizations[0].to[0].email === email && mail.content[0].value.startsWith(opening));
      for (let tries = 0; tries < 40 && !found(); tries++) await r.scheduled();
      assert.ok(found(), `${opening} to ${email}`);
      return Object.fromEntries(found().content.map(part => [part.type.split("/")[1], part.value]));
    };
    const once = (mail, sums) => { for (const part of [mail.plain, mail.html]) for (const sum of sums) assert.equal(part.split(sum).length - 1, 1, `${sum} once in ${part}`); };
    const ada = await pay(r, await hold(r, "colour", "Ada")), booked = await letter(ada.email, "See you soon, Ada.");
    once(booked, ["Deposit", "$30.00 USD", "$90.00 USD", "Cancellation policy", "$20.00 USD", (await ada.seen()).payment.balanceUrl]);
    const again = { startAt: (await r.client(`/api/public/manage/${ada.manage}/reschedule/availability?week=${ada.startAt.slice(0, 10)}`)).slots.at(-1).startAt, inviteeTimezone: "Europe/Berlin" };
    const { nonce } = await r.client(`/api/public/manage/${ada.manage}/reschedule/selection`, again);
    await r.client(`/api/public/manage/${ada.manage}/reschedule`, { ...again, nonce });
    once(await letter(ada.email, "A new time"), ["Deposit", "$30.00 USD"]);
    await r.client(`/api/public/manage/${ada.manage}/cancel`, {});
    const off = await letter(ada.email, "Your Colour is off.");
    once(off, ["$30.00 USD"]);
    assert.match(off.plain, /Refunded: \$30\.00 USD/u);

    // A Spanish confirmation is put together elsewhere and keeps the same lines.
    await r.owner(`/api/app/event-types/${colour.id}/confirmation-language`, { confirmationLanguage: "es" }, "PUT");
    const bea = await pay(r, await hold(r, "colour", "Bea"));
    once(await letter(bea.email, "See you soon, Bea."), ["$30.00 USD", "$90.00 USD", (await bea.seen()).payment.balanceUrl]);

    const { id: free } = await ok("event.create", write({ ...eventInput("free"), title: "Free" }));
    await words(free);
    await ok("event.publish", write({ id: free }));
    const { slots } = await r.client(`/api/public/book/salon/free/availability?week=${ada.startAt.slice(0, 10)}`);
    await ok("bookings.create", write({ eventTypeId: free, startAt: slots.at(-1).startAt, inviteeTimezone: "UTC", name: "Cy", email: "cy@example.invalid", answers: {} }), "book");
    assert.doesNotMatch((await letter("cy@example.invalid", "See you soon, Cy.")).plain, /paid|refund|policy/iu);

    // Words that cannot be saved are refused before anybody is asked for a yes to them.
    await ok("delivery.check", write({}));
    await ok("event.publish", write({ id }));
    await r.adopt({ ...autonomousPolicy(), rules: [...autonomousPolicy().rules, { id: "live", class: "live", do: "approval", approver: ["sponsor"], wait: "P30D" }] });
    const early = await save({ confirmationSubject: "Booked: {event_name}" });
    assert.equal(errorCode(early), "invalid_template", JSON.stringify(early.result ?? early));
    const { id: asked } = (await save({ calendarTitle: null, confirmationSubject: "Booked: {event name}", confirmationBody: "See you soon.\n{date and time}" })).result._meta["com.runeditrun/approval"];

    // Whoever is asked reads the words as a client would, and what stays as it is.
    const { approval: { summary } } = await (await r.api(`/agents/api/approvals/${asked}`)).json();
    assert.deepEqual(summary.items, ["Each new booking mails the client a confirmation", "Calendar invitations have the client's link to move or cancel",
      "Own confirmation subject: Booked: {event name}", "Own confirmation body: See you soon.\n{date and time}", "Everything else: Dial's own words"]);
  } finally { await r.close(); }
});

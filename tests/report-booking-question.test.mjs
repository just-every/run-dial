import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";
import { csvRecords } from "../src/core/features/move-in/providers/csv.ts";

const example = name => readFile(new URL(`../examples/kettle-and-crumb/${name}.json`, import.meta.url), "utf8").then(JSON.parse);

contract("REPORT-003", "booking list and owner CSV share an opt-in event question filter", async () => {
  const runtime = await bookingRuntime({ developmentMail: true });
  try {
    const { eventId: controlEventId } = await runtime.data("/__fixtures/setup", {});
    const profile = await example("profile");
    const definition = await example("event");
    const [question] = definition.questions;
    const privateQuestion = { ...question, key: "q_operator_private", label: "Private choice", required: false, private: true };
    const formula = '=HYPERLINK("https://example.test")';
    question.options.push({ value: formula, label: "Spreadsheet safety control" });
    await runtime.data("/api/app/profile", profile, 200, "PATCH");
    await runtime.data("/api/app/mail/check", {});
    const event = await runtime.data("/api/app/event-types", { ...definition, questions: [question, privateQuestion] }, 201);
    await runtime.data(`/api/app/event-types/${event.id}/publish`, {});
    const publicApi = `/api/public/book/${profile.handle}/${event.slug}`;
    const zone = profile.timezone;
    const checkedAt = Date.now();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(checkedAt);
    const week = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(checkedAt + 7 * 86_400_000);
    const thisWeek = await runtime.data(`${publicApi}/availability?${new URLSearchParams({ week: today, inviteeTimezone: zone })}`);
    assert.ok(thisWeek.slots.every(slot => Date.parse(slot.startAt) >= checkedAt + 86_400_000), "the bakery offers at least a day of notice");
    const { slots } = await runtime.data(`${publicApi}/availability?${new URLSearchParams({ week, inviteeTimezone: zone })}`);
    assert.ok(slots.length >= 2);
    const { startAt } = slots[0];
    const selection = await runtime.data(`${publicApi}/selection`, { startAt, inviteeTimezone: zone }, 201);
    const publicBody = { startAt, inviteeTimezone: zone, nonce: selection.nonce, name: "Café June", email: "june@example.test" };
    await runtime.data(`${publicApi}/confirm`, { ...publicBody, answers: {} }, 400);
    const publicBooking = await runtime.data(`${publicApi}/confirm`, { ...publicBody, answers: { [question.key]: "standing-order" } }, 201);
    const operatorBooking = await runtime.data("/api/app/bookings", {
      eventTypeId: event.id, startAt: slots[1].startAt, inviteeTimezone: zone, name: "Café North", email: "north@example.test",
      answers: { [question.key]: formula, [privateQuestion.key]: "new-account" },
    }, 201);

    const after = new URLSearchParams({ eventTypeId: event.id, questionKey: question.key });
    const filtered = new URLSearchParams(after);
    filtered.set("answerValue", "standing-order");
    filtered.set("query", "CAFÉ");
    const listPath = "/api/app/bookings";
    const reportPath = "/api/app/reports/bookings.csv";
    const list = await runtime.api(`${listPath}?${filtered}`);
    assert.equal(list.status, 200);
    assert.equal(list.headers.get("X-Total-Count"), "1");
    const matches = await list.json();
    assert.deepEqual(matches.map(row => row.id), [publicBooking.bookingReference]);
    assert.equal(matches[0].answers.find(answer => answer.key === question.key).value, "standing-order");
    assert.equal((await runtime.data(`${listPath}?${after}&answerValue=STANDING-ORDER`)).length, 0);

    async function csv(query) {
      const response = await runtime.api(`${reportPath}?${query}`);
      assert.equal(response.status, 200);
      return csvRecords(await response.text());
    }
    const column = `answer:${question.key}`;
    const selected = await csv(`${filtered}&limit=1&offset=3`);
    assert.deepEqual(selected.map(row => [row.bookingId, row[column]]), [[publicBooking.bookingReference, "standing-order"]]);
    const all = await csv(after);
    assert.deepEqual(all.map(row => [row.bookingId, row[column]]), [[publicBooking.bookingReference, "standing-order"], [operatorBooking.id, `'${formula}`]]);
    assert.ok(all.every(row => !Object.hasOwn(row, `answer:${privateQuestion.key}`)));
    const standard = await csv(new URLSearchParams({ eventTypeId: event.id }));
    assert.ok(standard.every(row => !Object.hasOwn(row, column)));
    for (const path of [listPath, reportPath]) {
      for (const invalid of [
        { questionKey: question.key },
        { eventTypeId: event.id, answerValue: "standing-order" },
        { eventTypeId: controlEventId, questionKey: question.key },
        { eventTypeId: event.id, questionKey: privateQuestion.key },
      ]) {
        assert.equal((await runtime.api(`${path}?${new URLSearchParams(invalid)}`)).status, 400);
      }
      assert.equal((await runtime.api(`${path}?${after}`, { headers: { cookie: "" } })).status, 401);
    }

    const details = { ...definition, hours: undefined, alternativeRequestsEnabled: undefined };
    const relabelled = { ...question, options: question.options.map(option => ({ ...option, label: `Updated: ${option.label}` })) };
    await runtime.data(`/api/app/event-types/${event.id}/details`, { ...details, questions: [relabelled, privateQuestion] }, 200, "PATCH");
    assert.deepEqual((await csv(filtered)).map(row => row[column]), ["standing-order"], "changing the public label preserves the saved answer");

    await runtime.data(`/api/app/event-types/${event.id}/details`, { ...details, questions: [{ ...relabelled, private: true }, privateQuestion] }, 200, "PATCH");
    for (const path of [listPath, reportPath]) {
      const response = await runtime.api(`${path}?${filtered}`);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, "booking_question_unavailable");
    }
    const record = await runtime.data(`${listPath}/${publicBooking.bookingReference}`);
    assert.equal(record.answers.find(answer => answer.key === question.key).value, "standing-order", "reporting privacy preserves the owner record");
  } finally {
    await runtime.close();
  }
});

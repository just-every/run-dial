import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { contract } from "./contract.mjs";
import { bookingRuntime } from "./move-in/booking-runtime.mjs";
import { csvRecords } from "../src/core/features/move-in/providers/csv.ts";

const sample = async name => JSON.parse(await readFile(new URL(`../examples/saltmarsh-outdoor/${name}.json`, import.meta.url), "utf8"));

contract(["EVENT-003", "OPER-003", "REPORT-003"], "a warehouse visit carries its chosen category from booking creation to the filtered list and opt-in CSV", async () => {
  const runtime = await bookingRuntime();
  const { data, api, db } = runtime;
  try {
    const profile = await sample("profile");
    const input = await sample("event");
    const [category] = input.questions;
    const privateChoice = { ...category, key: "q_private_gear_category", label: "Private answer", private: true };
    await data("/api/app/profile", profile, 200, "PATCH");
    const event = await data("/api/app/event-types", { ...input, questions: [] }, 201);
    assert.equal(event.minimumNoticeMinutes, 1440);
    await data("/api/app/mail/check", {});
    await data(`/api/app/event-types/${event.id}/publish`, {});

    const base = `/api/public/book/${profile.handle}/${event.slug}`;
    const week = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const { slots } = await data(`${base}/availability?week=${week}`);
    const distinct = slots.filter((slot, index) => index === 0 || slot.hostDate !== slots[index - 1].hostDate);
    assert.ok(distinct.length >= 3);
    const inviteeTimezone = profile.timezone;
    const near = new Date(Date.now() + 12 * 60 * 60_000).toISOString();
    const diagnosis = await data(`/api/app/event-types/${event.id}/availability-diagnostics?startAt=${near}`);
    assert.ok(diagnosis.exclusions.includes("minimum_notice"));
    await data("/api/app/bookings", {
      eventTypeId: event.id, startAt: distinct[2].startAt, inviteeTimezone, name: "Earlier guest",
      email: "earlier@example.test", answers: {},
    }, 201);
    const detailsInput = { ...input };
    delete detailsInput.hours;
    delete detailsInput.alternativeRequestsEnabled;
    await data(`/api/app/event-types/${event.id}/details`, { ...detailsInput, questions: [...input.questions, privateChoice] }, 200, "PATCH");
    const startAt = distinct[0].startAt;
    const { nonce } = await data(`${base}/selection`, { startAt, inviteeTimezone }, 201);
    const details = { nonce, startAt, inviteeTimezone, name: "River Greene", email: "river@example.test" };
    await data(`${base}/confirm`, { ...details, answers: { [privateChoice.key]: "camp_kitchen" } }, 400);
    await data(`${base}/confirm`, { ...details, answers: { [category.key]: "unknown", [privateChoice.key]: "camp_kitchen" } }, 400);
    await data(`${base}/confirm`, { ...details, answers: { [category.key]: "hiking_packs", [privateChoice.key]: "camp_kitchen" } }, 201);
    await data("/api/app/bookings", {
      eventTypeId: event.id, startAt: distinct[1].startAt, inviteeTimezone, name: "Brook Ellis", email: "brook@example.test",
      answers: { [category.key]: "paddling_pfd", [privateChoice.key]: "camp_kitchen" },
    }, 201);

    const params = new URLSearchParams({ eventTypeId: event.id, choiceQuestion: category.key, choiceValue: "hiking_packs" });
    const list = `/api/app/bookings?${params}`;
    const report = "/api/app/reports/bookings.csv";
    const readCsv = async query => {
      const response = await api(`${report}?${query}`);
      assert.equal(response.status, 200);
      return csvRecords(await response.text());
    };
    assert.equal((await api(list, { headers: { cookie: "" } })).status, 401);
    assert.equal((await api(`${report}?${params}`, { headers: { cookie: "" } })).status, 401);
    assert.equal((await api(list)).headers.get("X-Total-Count"), "1");
    const rows = await data(list);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].inviteeName, "River Greene");
    assert.equal(rows[0].answers.find(answer => answer.key === category.key)?.value, "hiking_packs");
    assert.equal(rows[0].choiceAnswer, "hiking_packs");
    const matching = await readCsv(params);
    assert.deepEqual(matching.map(row => row.bookingId), rows.map(row => row.id));
    assert.equal(matching[0].choiceAnswer, "hiking_packs");
    assert.ok(!Object.values(matching[0]).includes("camp_kitchen"));

    params.delete("choiceValue");
    assert.deepEqual((await data(`/api/app/bookings?${params}`)).map(row => row.choiceAnswer), ["hiking_packs", "paddling_pfd", null]);
    assert.deepEqual((await readCsv(params)).map(row => row.choiceAnswer), ["hiking_packs", "paddling_pfd", ""]);
    assert.equal((await readCsv("eventTypeId=" + event.id))[0].choiceAnswer, undefined);
    params.set("choiceQuestion", privateChoice.key);
    assert.equal((await api(`${report}?${params}`)).status, 400);
    assert.equal((await api(`/api/app/bookings?${params}`)).status, 400);
    assert.equal((await api(`${report}?choiceQuestion=${category.key}`)).status, 400);

    // Making a question reportable must not disclose answers collected as private.
    await data(`/api/app/event-types/${event.id}/details`, {
      ...detailsInput, questions: [category, { ...privateChoice, private: false }],
    }, 200, "PATCH");
    assert.deepEqual((await readCsv(params)).map(row => row.choiceAnswer), ["", "", ""]);
    assert.deepEqual((await data(`/api/app/bookings?${params}`)).map(row => row.choiceAnswer), [null, null, null]);
    params.set("choiceValue", "camp_kitchen");
    assert.deepEqual(await readCsv(params), []);
    assert.deepEqual(await data(`/api/app/bookings?${params}`), []);

    // Simulate a pre-migration answer, whose value is still present on the operator record.
    await db.prepare("UPDATE booking_answers SET private_at_collection = NULL WHERE booking_id = ? AND question_key = ?")
      .bind(rows[0].id, category.key).run();
    params.set("choiceQuestion", category.key);
    params.delete("choiceValue");
    assert.deepEqual((await readCsv(params)).map(row => row.choiceAnswer), ["", "paddling_pfd", ""]);
    const [legacy] = await data(`/api/app/bookings?${params}`);
    assert.equal(legacy.choiceAnswer, null);
    assert.equal(legacy.answers.find(answer => answer.key === category.key)?.value, "hiking_packs");
  } finally {
    await runtime.close();
  }
});

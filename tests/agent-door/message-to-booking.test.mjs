import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { errorCode } from "../../modules/agent-door/conformance/protocol.mjs";
import { at, capacityFixture, monday, plus, write, zone } from "./capacity-fixture.mjs";

contract(["BOOK-004", "BOOK-010", "BOOK-012", "AGENT-001"], "a customer's message becomes one booking, however often agents read it, and the answer holds what a reply needs", async () => {
  const mail = [];
  const r = await capacityFixture({ interceptMail: async request => {
    const message = await request.json();
    mail.push({ to: message.personalizations[0].to[0].email, subject: message.subject, text: JSON.stringify(message) });
  } });
  try {
    await r.release();
    const mobile = { key: "q_mobile_number_key", kind: "phone", label: "Mobile", required: true, options: [] };
    const event = await r.publish("first-visit", { description: "An hour with a first treatment. USD 70, paid at the practice.",
      durationMinutes: 60, bookingHorizonDays: 365, availability: [1, 2, 3, 4, 5].map(weekday => ({ weekday, startMinute: 540, endMinute: 720 })), questions: [mobile] });
    const policy = cancellationCutoffMinutes => r.owner(`event-types/${event.id}/booking-policy`,
      { lockedTimezone: null, rescheduleCutoffMinutes: 1440, cancellationCutoffMinutes, maxInviteeReschedules: null }, "PUT");
    await policy(1440);

    // The slot carries the time as the customer says it, so nobody converts one by hand.
    const { slots } = await r.ok("availability.slots", { eventTypeId: event.id, week: monday, inviteeTimezone: zone }, "dial:availability");
    const { startAt } = slots.find(slot => slot.local.startsWith("Monday") && slot.local.endsWith("at 09:00"));
    assert.equal(startAt, at(monday, "09:00"));
    const ticket = { reference: "helpdesk:T-4711", link: "https://help.example.invalid/tickets/T-4711" };
    const ask = (start, message, name = "Ann Example") => write({ eventTypeId: event.id, startAt: start, inviteeTimezone: zone, name,
      email: "ann@example.invalid", answers: { [mobile.key]: "(415) 555-0100" }, message });

    // Two agents read the same ticket at once. One books, and the other learns of that booking.
    const answers = await Promise.all([at(monday, "09:00"), at(monday, "11:00")].map(start => r.ok("bookings.create", ask(start, ticket), "dial:book")));
    const booked = answers.find(answer => !answer.alreadyMade), other = answers.find(answer => answer.alreadyMade);
    assert.equal(other?.id, booked.id);
    assert.equal(await r.count("bookings"), 1);
    // So does a later session, which cannot know about the first.
    r.consentAgain();
    const again = await r.ok("bookings.create", ask(at(plus(monday, 1), "09:00"), ticket), "dial:book");
    assert.deepEqual([again.id, again.alreadyMade, again.inviteeName, again.notices.queued], [booked.id, true, "Ann Example", false]);
    // One conversation can still ask for two visits.
    const second = await r.ok("bookings.create", ask(at(plus(monday, 1), "09:00"), { ...ticket, reference: ticket.reference + "#2" }, "Ben Example"), "dial:book");
    assert.notEqual(second.id, booked.id);
    assert.equal(await r.count("bookings"), 2);

    assert.match(second.reply.start, /^Tuesday \d+ \w+ \d{4} at 09:00$/);
    assert.match(second.reply.cancelUntil, /^Monday .* at 09:00$/);
    assert.match(second.reply.serviceDescription, /USD 70/);
    assert.match(second.notices.next, /do not send your own message about this/);

    // Dial tells the customer once about each booking, however often it was asked, and never where it came from.
    const told = async (subject, times) => {
      const toAnn = () => mail.filter(message => message.to === "ann@example.invalid" && message.subject.startsWith(subject)).length;
      for (let wait = 0; toAnn() < times && wait < 80; wait++) await new Promise(resolve => setTimeout(resolve, 250));
      assert.equal(toAnn(), times, subject);
    };
    await told("Confirmed", 2);

    // The customer rings: their number finds the visits, and the ticket finds what it led to.
    const find = query => r.ok("bookings.list", { query }, "dial:read");
    for (const query of ["415 555 0100", "+1 415-555-0100", ticket.reference])
      assert.deepEqual((await find(query)).bookings.map(({ id }) => id).sort(), [booked.id, second.id].sort(), query);
    assert.equal((await find("415 555 0199")).totalCount, 0);
    assert.equal((await find("helpdesk:T-47")).totalCount, 0);

    // The owner sees why each change was made. A longer notice then names the time that has passed.
    const call = { reference: "phone:CN-9" };
    await r.ok("bookings.reschedule", write({ id: second.id, occurrenceId: second.occurrence.id, startAt: at(plus(monday, 2), "09:00"), inviteeTimezone: zone, message: call }), "dial:reschedule");
    const record = await r.owner(`bookings/${second.id}`);
    assert.deepEqual(record.history.map(entry => [entry.action, entry.message?.reference]), [["created", ticket.reference + "#2"], ["rescheduled", call.reference]]);
    await policy(60 * 24 * 60);
    const late = await r.call("bookings.cancel", write({ id: second.id, occurrenceId: record.occurrence.id }), "dial:cancel");
    assert.equal(errorCode(late), "policy_blocked");
    assert.match(JSON.stringify(late), /The time to cancel this booking ended \w+ \d+ \w+ \d{4} at 09:00 \(America\/New_York\), 1440 hours before its start on Wednesday/);

    await told("Rescheduled", 1);
    await told("Confirmed", 2);
    assert.doesNotMatch(mail.map(({ text }) => text).join("\n"), /helpdesk|CN-9|T-4711/);
  } finally { await r.close(); }
});

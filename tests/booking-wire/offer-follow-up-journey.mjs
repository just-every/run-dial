import assert from "node:assert/strict";
import { confirmAuthLink } from "../auth-client.mjs";
import { pollEvent } from "../polls/fixture.mjs";
import { wireMail, recipient, textBody } from "./mail-contracts.mjs";

const dayMs = 86_400_000;

export async function offerFollowUpJourney({ data, call, state, future, checks }) {
  const event = await pollEvent(data, "offer-follow-up");
  const base = `/api/public/book/dial-host/${event.slug}`;
  const week = new Date(Date.parse(future) + 7 * dayMs).toISOString().slice(0, 10);
  const availability = () => data(`${base}/availability?week=${week}`);
  const slots = (await availability()).slots.slice(0, 9);
  assert.equal(slots.length, 9);
  const create = async (indexes, email, expiresIn = 8) => {
    const offeredStarts = indexes.map(index => slots[index].startAt);
    const offer = await data("/api/app/booking-links", {
      eventTypeId: event.id, kind: "single_use", offeredStarts, holdHours: 168,
      expiresAt: new Date(Date.now() + expiresIn * dayMs).toISOString(), followUpEmail: email,
    }, 201);
    const createdAt = (await data("/api/app/booking-links")).find(row => row.id === offer.id).createdAt;
    return { ...offer, offeredStarts, email, createdAt, link: new URL(offer.url).searchParams.get("link") };
  };

  const open = await create([0], "unanswered-offer@example.test");
  const booked = await create([1], "booked-offer@example.test");
  const declined = await create([2, 3], "declined-offer@example.test");
  const silent = await create([4]);
  const expires = await create([5], "expiring-offer@example.test", 3);
  const blocked = await create([7], "blocked-offer@example.test");
  const erased = await create([6], "erased-offer@example.test");
  await call(`${base.replace(event.slug, "different-event")}/decline`, { link: open.link }, 404);
  const eventView = `/api/public/events/dial-host/${event.slug}`;
  assert.equal((await data(`${eventView}?link=${open.link}`)).offerDeclinable, true);
  assert.equal((await data(`${eventView}?link=${silent.link}`)).offerDeclinable, undefined);
  await call(`${base}/decline`, { link: silent.link }, 404);
  const held = slotsByStart(await availability());
  assert.ok(declined.offeredStarts.every(start => !held.has(start)));

  const clock = (instant, days, adjustment = 0) => new Date(Date.parse(instant) + days * dayMs + adjustment).toISOString();
  const cron = async instant => {
    const result = await data("/__fixtures/delivery-cron", { now: instant });
    assert.equal(result.acknowledged, result.enqueued);
  };
  const offerMessages = (snapshot, offer) => wireMail(snapshot).filter(message =>
    recipient(message).includes(offer.email) && textBody(message).includes(offer.url));
  const expectOfferMail = (snapshot, offer, count) => {
    const messages = offerMessages(snapshot, offer);
    assert.deepEqual(messages.map(message => message.subject).sort(), [
      `Choose a time for ${event.title}`,
      `Reminder: Choose a time for ${event.title}`,
      `Final reminder: Choose a time for ${event.title}`,
    ].slice(0, count).sort());
  };

  const sentAt = erased.createdAt;
  await cron(sentAt);
  await cron(clock(sentAt, 2, -1));
  let snapshot = await state();
  for (const offer of [open, booked, declined, expires, blocked, erased]) expectOfferMail(snapshot, offer, 1);
  assert.equal(snapshot.delivery_outbox.some(row => row.idempotency_key.startsWith(`booking-offer:${silent.id}:`)), false);

  const preview = await data("/api/app/privacy/preview", { email: erased.email.toUpperCase() });
  const receipt = await data("/api/app/privacy/erase", { email: erased.email.toUpperCase(), confirmation: preview.confirmation, expiresAt: preview.expiresAt });
  assert.equal(receipt.localComplete, true);
  await call(`${eventView}?link=${erased.link}`, undefined, 404);
  assert.ok(slotsByStart(await availability()).has(erased.offeredStarts[0]));

  const rule = await data("/api/app/blocked-addresses", { kind: "email", value: blocked.email }, 201);
  await cron(clock(sentAt, 2));
  await cron(clock(sentAt, 2));
  await call(`/api/app/blocked-addresses/${rule.id}`, undefined, 204, "DELETE");
  snapshot = await state();
  for (const offer of [open, booked, declined, expires]) expectOfferMail(snapshot, offer, 2);
  assert.equal(snapshot.delivery_outbox.some(row => row.idempotency_key.startsWith(`booking-offer:${erased.id}:`)), false);

  const startAt = booked.offeredStarts[0];
  const selection = await data(`${base}/selection`, { link: booked.link, startAt, inviteeTimezone: "UTC" }, 201);
  await data(`${base}/confirm`, {
    link: booked.link, nonce: selection.nonce, startAt, inviteeTimezone: "UTC",
    name: "Synthetic Invitee", email: booked.email, answers: {},
  }, 201);
  await call(`${base}/decline`, { link: booked.link }, 404);

  // Sessionless recipients can decline only their own live capability. Concurrent clicks share one notice.
  const origin = process.env.DIAL_REVIEW_ORIGIN;
  const decline = async (path, link) => {
    const response = await fetch(origin + path, {
      method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ link }),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await decline(`${base}/decline`, "a".repeat(43))).status, 404);
  assert.equal((await decline(`${base.replace("dial-host", "another-host")}/decline`, declined.link)).status, 404);
  const results = await Promise.all([decline(`${base}/decline`, declined.link), decline(`${base}/decline`, declined.link)]);
  assert.deepEqual(results, Array(2).fill({ status: 200, body: { declined: true } }));
  const released = slotsByStart(await availability());
  assert.ok(declined.offeredStarts.every(start => released.has(start)));
  await call(`${eventView}?link=${declined.link}`, undefined, 404);

  await cron(clock(sentAt, 5, -1));
  expectOfferMail(await state(), open, 2);
  await cron(clock(sentAt, 5));
  await cron(clock(sentAt, 6));
  snapshot = await state();
  expectOfferMail(snapshot, open, 3);
  for (const offer of [booked, declined, expires]) expectOfferMail(snapshot, offer, 2);
  expectOfferMail(snapshot, blocked, 1);
  const notices = wireMail(snapshot).filter(message => message.subject === `Time offer declined: ${event.title}`);
  assert.equal(notices.length, 1);
  assert.deepEqual(recipient(notices[0]), ["operator@dial.test"]);
  assert.ok(textBody(notices[0]).includes("held times have been released"));

  // Enqueue in isolation so a real Cron/Queue replay can exercise an outage.
  const late = await create([8], "late-offer@example.test", 15);
  const lateSentAt = clock(late.createdAt, 6);
  await cron(lateSentAt);
  await cron(lateSentAt);
  expectOfferMail(await state(), late, 1);
  await cron(clock(lateSentAt, 2, -1));
  expectOfferMail(await state(), late, 1);
  await cron(clock(lateSentAt, 2));
  expectOfferMail(await state(), late, 2);
  await cron(clock(lateSentAt, 5, -1));
  expectOfferMail(await state(), late, 2);
  await cron(clock(lateSentAt, 5));
  expectOfferMail(await state(), late, 3);

  const formerHost = "former-offer-host@example.test";
  const { operator } = await data("/api/app/operators", { email: formerHost }, 201);
  const invitation = (await data("/__test/mail")).map(row => row.message).find(message => message.to.includes(formerHost));
  assert.ok(invitation, "the invited host receives a native sign-in message");
  const inviteLink = invitation.text.match(/https?:\/\/\S+\/auth\/confirm\?token=\S+/u)?.[0];
  assert.ok(inviteLink);
  const signedIn = await confirmAuthLink(inviteLink);
  assert.equal(signedIn.status, 303);
  const authoredStart = erased.offeredStarts[0];
  const authoredResponse = await fetch(origin + "/api/app/booking-links", {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: signedIn.headers.get("set-cookie").split(";")[0] },
    body: JSON.stringify({
      eventTypeId: event.id, kind: "single_use", offeredStarts: [authoredStart], holdHours: 48,
      expiresAt: clock(new Date().toISOString(), 7), followUpEmail: "independent-recipient@example.test",
    }),
  });
  assert.equal(authoredResponse.status, 201);
  const authored = await authoredResponse.json();
  const authoredLink = new URL(authored.url).searchParams.get("link");
  assert.equal((await data(`${eventView}?link=${authoredLink}`)).offerDeclinable, true);
  await call(`/api/app/operators/${operator.id}/remove`, undefined, 204, "POST");
  await call(`${eventView}?link=${authoredLink}`, undefined, 404);
  assert.ok(slotsByStart(await availability()).has(authoredStart));
  assert.equal((await state()).delivery_outbox.some(row => row.idempotency_key.startsWith(`booking-offer:${authored.id}:`)), false);

  checks.push("AGENT-003 sends one offer and at most two follow-ups at the granted offsets. Booking, decline and expiry stop later mail, and declining releases all held times and notifies the host once.");
}

function slotsByStart(availability) {
  return new Set(availability.slots.map(slot => slot.startAt));
}

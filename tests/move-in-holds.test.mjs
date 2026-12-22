import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { contract } from "./contract.mjs";
import { sourceCalendar } from "./agent-door/move-in-fixture.mjs";
import { startPaymentRuntime } from "./booking-wire/payment-runtime.mjs";
import { paymentFetch } from "./booking-wire/payment-request.mjs";

// The production app in the booking-wire Worker, with Stripe synthetic at the HTTP edge.
async function host(t, port, eventSettings = {}) {
  const state = await mkdtemp(resolve(tmpdir(), "dial-move-holds-")), origin = `http://127.0.0.1:${port}`;
  let runtime, cookie;
  t.after(async () => { await runtime?.dispose(); await rm(state, { recursive: true, force: true }); });
  runtime = await startPaymentRuntime({ state, port, origin, capture: () => {} });
  async function call(path, body, expected = 200, method = body === undefined ? "GET" : "POST", headers = {}) {
    let payload = typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body), type = "application/json";
    if (body instanceof FormData) {
      const encoded = new Response(body);
      type = encoded.headers.get("content-type");
      payload = Buffer.from(await encoded.arrayBuffer());
    }
    const response = await paymentFetch(origin + path, { method, headers: { origin, "content-type": type, ...(cookie ? { cookie } : {}), ...headers }, ...(payload === undefined ? {} : { body: payload }) });
    if (expected !== null && response.status !== expected) assert.fail(`${method} ${path.split("?")[0]} ${response.status}: ${await response.text()}`);
    return response;
  }
  const data = async (...args) => (await call(...args)).json();
  await call("/wire/init", {});
  const boot = await call("/auth/bootstrap", { token: "dial-test-only-setup-token-at-least-32", displayName: "Payments owner", returnTo: "/app" }, 303);
  cookie = boot.headers.get("set-cookie").split(";")[0];
  await data("/__fixtures/setup", {});
  await call("/__fixtures/payments/connect", { accountId: "acct_wirehost" }, 204);
  const published = async (slug, price) => {
    const event = await data("/api/app/event-types", { slug, title: `Synthetic ${slug}`, description: "A working session.", durationMinutes: 60, color: "#176b5a", locationType: "fixed_link", locationLabel: "Video room", locationValue: "https://meet.example.test/room", listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 60, minimumNoticeMinutes: 0, bookingHorizonDays: 365, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [], availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })), ...eventSettings }, 201);
    if (price) await data(`/api/app/event-types/${event.id}/price`, { amountCents: price, durationPrices: [] }, 200, "PUT");
    await data(`/api/app/event-types/${event.id}/publish`, {});
    return { ...event, book: `/api/public/book/dial-host/${slug}` };
  };
  const paid = await published("paid-hold", 9000), free = await published("offer-hold");
  const snapshot = () => data("/wire/state");

  /** A payer on Stripe's page: the time is held and nothing is booked yet. */
  async function checkout(startAt, email) {
    const selection = await data(`${paid.book}/selection`, { startAt, inviteeTimezone: "UTC" }, 201);
    await data(`${paid.book}/confirm`, { nonce: selection.nonce, startAt, inviteeTimezone: "UTC", name: "Paying guest", email, answers: {} }, 202);
    const rows = await snapshot(), hold = rows.payment_holds.find(row => row.start_at === startAt && row.state === "held");
    assert.ok(hold, "the time is held while the customer pays");
    return { holdId: hold.id, sessionId: hold.checkout_session_id };
  }
  /** Stripe takes the money and sends its signed event; what Dial then holds for that payer. */
  async function finishPaying({ holdId, sessionId }) {
    const session = await data("/__fixtures/payments/pay", { sessionId });
    const payload = JSON.stringify({ id: `evt_${sessionId}`, object: "event", type: "checkout.session.completed", account: "acct_wirehost", livemode: false, created: Math.floor(Date.now() / 1000), data: { object: session } });
    const timestamp = Math.floor(Date.now() / 1000), signature = createHmac("sha256", "whsec_wiretest").update(`${timestamp}.${payload}`).digest("hex");
    await call("/api/webhooks/stripe", payload, 200, "POST", { "stripe-signature": `t=${timestamp},v1=${signature}` });
    const rows = await snapshot(), hold = rows.payment_holds.find(row => row.id === holdId);
    return { charged: session.payment_status, hold: hold.state, reason: hold.ended_reason, booked: rows.bookings.filter(row => row.id === hold.booking_id).length };
  }
  const paidAndBooked = { charged: "paid", hold: "confirmed", reason: null, booked: 1 };

  /** An ordinary visitor booking a free time: the status that stops them, or 201. */
  async function visit(startAt, email = "visitor@example.invalid") {
    const selection = await call(`${free.book}/selection`, { startAt, inviteeTimezone: "UTC" }, null);
    if (selection.status !== 201) return selection.status;
    const { nonce } = await selection.json();
    return (await call(`${free.book}/confirm`, { nonce, startAt, inviteeTimezone: "UTC", name: "Ordinary visitor", email, answers: {} }, null)).status;
  }

  async function offer(startAt) {
    const made = await data("/api/app/booking-links", { eventTypeId: free.id, kind: "single_use", offeredStarts: [startAt], holdHours: 48, expiresAt: new Date(Date.now() + 4 * 86400000).toISOString() }, 201);
    return { id: made.id, link: new URL(made.url).searchParams.get("link"), startAt };
  }
  async function accept({ link, startAt }) {
    const selection = await call(`${free.book}/selection`, { link, startAt, inviteeTimezone: "UTC" }, null);
    if (selection.status !== 201) return selection.status;
    const { nonce } = await selection.json();
    return (await call(`${free.book}/confirm`, { link, nonce, startAt, inviteeTimezone: "UTC", name: "Offered guest", email: "offered@example.invalid", answers: {} }, null)).status;
  }

  const form = (files, options) => {
    const body = new FormData();
    body.set("options", JSON.stringify({ choices: {}, ...options }));
    for (const file of files) body.append("files", new File([file.text], file.name, { type: "application/json" }));
    return body;
  };
  async function review(files) {
    const asOf = new Date().toISOString();
    return { files, asOf, ...await data("/api/app/move-in/preview", form(files, { asOf })) };
  }
  /** Save the reviewed plan. Nothing in the schedule changes until its steps run. */
  const save = async ({ files, asOf, report, uploadIdentity }) =>
    (await data("/api/app/move-in/apply", form(files, { asOf, uploadIdentity, fingerprint: report.fingerprint, acknowledged: true }))).job.id;
  /** Run a saved move to its end: "completed", or "refused" when Dial will not take one of its times. */
  async function finish(jobId) {
    for (let step = 0, state; state !== "completed"; step++) {
      assert.ok(step < 30, "the move finishes");
      const response = await call(`/api/app/move-in/jobs/${jobId}/resume`, {}, null);
      if (response.status !== 200) return "refused";
      ({ job: { state } } = await response.json());
    }
    return "completed";
  }
  const movedIn = async () => (await snapshot()).bookings.filter(row => row.imported === 1 && row.state === "confirmed").map(row => row.invitee_email).sort();
  const discard = async jobId => {
    for (let step = 0, state; state !== "undone" && state !== "rolled_back"; step++) {
      assert.ok(step < 30, "the undo finishes");
      ({ job: { state } } = await data(`/api/app/move-in/jobs/${jobId}/undo`, {}));
    }
  };
  return { free, call, data, snapshot, checkout, finishPaying, paidAndBooked, visit, offer, accept, review, save, finish, movedIn, discard };
}

// The capture also carries the clinic's own history; only the visits listed here matter.
const listed = (report, list) => report.items.filter(item => item.kind === "bookings" && list.some(visit => item.startAt?.startsWith(visit.day)));
const startsOf = (report, list) => listed(report, list).map(item => new Date(item.startAt).toISOString()).sort();
const twoVisits = () => { const source = sourceCalendar(); return { ...source, list: [source.booking(1, 0), source.booking(2, 1)] }; };

contract(["DATA-003", "BOOK-002"], "a move reviewed before a customer started paying does not take the held time from them", async t => {
  const dial = await host(t, 15771), { files, list } = twoVisits();
  const review = await dial.review(files(list)), [first] = startsOf(review.report, list);
  const job = await dial.save(review);
  const payer = await dial.checkout(first, "payer@example.invalid");
  const applied = await dial.finish(job);
  const paid = await dial.finishPaying(payer);
  assert.deepEqual({ paid, applied, movedIn: await dial.movedIn() }, { paid: dial.paidAndBooked, applied: "refused", movedIn: [] });
  // The next review names the time as one Dial did not take, and brings in the rest.
  await dial.discard(job);
  const again = await dial.review(files(list));
  assert.deepEqual([again.report.bookingCounts.toImport, again.report.bookingCounts.overlapping], [1, 1]);
  assert.equal(await dial.finish(await dial.save(again)), "completed");
  assert.deepEqual(await dial.movedIn(), [list[1].email]);
});

contract(["DATA-003", "BOOK-002"], "a move reviewed before a time was offered does not take the offered time", async t => {
  const dial = await host(t, 15772), { files, list } = twoVisits();
  const review = await dial.review(files(list)), [first] = startsOf(review.report, list);
  const job = await dial.save(review);
  const offered = await dial.offer(first);
  const applied = await dial.finish(job);
  assert.deepEqual({ applied, movedIn: await dial.movedIn(), accepted: await dial.accept(offered) },
    { applied: "refused", movedIn: [], accepted: 201 });
});

contract(["DATA-003", "BOOK-002"], "a review lists times under a live payment or offer hold as not held and a later capture brings in one that lapsed", async t => {
  const dial = await host(t, 15773), source = sourceCalendar();
  const list = [source.booking(1, 0), source.booking(2, 1), source.booking(3, 2), source.booking(4, 3)];
  const [paying, offeredAt, abandoning] = startsOf((await dial.review(source.files(list))).report, list);
  const payer = await dial.checkout(paying, "payer@example.invalid");
  const offered = await dial.offer(offeredAt);
  const abandoned = await dial.checkout(abandoning, "abandoned@example.invalid");

  const review = await dial.review(source.files(list));
  const held = listed(review.report, list).filter(item => item.bookingOutcome === "overlapping");
  const applied = await dial.finish(await dial.save(review));
  // The held customers finish: what each gets, beside what the review said and what moved in.
  assert.deepEqual({ applied, paid: await dial.finishPaying(payer), accepted: await dial.accept(offered), movedIn: await dial.movedIn(),
    notHeld: held.map(item => [new Date(item.startAt).toISOString(), item.outcome, item.reason.split(",")[0]]).sort() },
  { applied: "completed", paid: dial.paidAndBooked, accepted: 201, movedIn: [list[3].email], notHeld: [
    [paying, "rejected", "A customer is paying for this time in Dial"],
    [offeredAt, "rejected", "This time is offered to someone on a private link in Dial"],
    [abandoning, "rejected", "A customer is paying for this time in Dial"]] });

  // The third customer never pays: once Dial releases the time, a newer capture brings that visit in.
  await dial.call("/__fixtures/payments/window-ended", { holdId: abandoned.holdId }, 204);
  const later = await dial.review(source.files(list));
  assert.equal(later.report.mode, "catch-up");
  assert.equal(later.report.bookingCounts.toImport, 1);
  assert.equal(await dial.finish(await dial.save(later)), "completed");
  assert.deepEqual(await dial.movedIn(), [list[2].email, list[3].email].sort());
});

contract(["DATA-003", "BOOK-002"], "a review lists a time awaiting the host's approval as not held, so a refused move is put right by reviewing again", async t => {
  const dial = await host(t, 15777), { files, list } = twoVisits();
  const review = await dial.review(files(list)), [first] = startsOf(review.report, list);
  const job = await dial.save(review);
  // A visitor asks for the first time while the saved move waits.
  await dial.data(`/api/app/event-types/${dial.free.id}/approval`, { required: true, windowHours: 24 }, 200, "PUT");
  assert.equal(await dial.visit(first), 202, "the request waits for the host");
  assert.equal(await dial.finish(job), "refused");
  await dial.discard(job);

  const again = await dial.review(files(list));
  const notHeld = listed(again.report, list).filter(item => item.bookingOutcome === "overlapping");
  assert.deepEqual(notHeld.map(item => [new Date(item.startAt).toISOString(), item.outcome, item.reason.split(",")[0]]),
    [[first, "rejected", "Someone's request for this time is waiting for an answer in Dial"]]);
  assert.equal(await dial.finish(await dial.save(again)), "completed");
  assert.deepEqual(await dial.movedIn(), [list[1].email]);
});

// The fixture's host keeps Brisbane time, where these hours of a UTC date fall on that same date.
const on = (day, hour) => `${day}T${hour}:00:00.000Z`;
const onePerDay = { dayCount: 1, weekCount: null, monthCount: null, dayMinutes: null, weekMinutes: null, monthMinutes: null, inviteeGapMinutes: 0 };
const caps = [
  ["an event's daily cap", { hostDayBookingLimit: 1 }, async () => {}],
  ["the host's booking limit", {}, dial => dial.data("/api/app/booking-limits/host", onePerDay, 200, "PUT")],
];

for (const [index, [name, eventSettings, limit]] of caps.entries()) {
  contract(["DATA-003", "PAY-001"], `a move that fills a day under ${name} does not cost a customer already paying for that day their booking`, async t => {
    const dial = await host(t, 15774 + index, eventSettings), { files, list } = twoVisits();
    await limit(dial);
    const day = list[0].day, review = await dial.review(files([list[0]]));
    const payer = await dial.checkout(on(day, "11"), "payer@example.invalid");
    // The moved-in visit is already sold at the old scheduler, so the day takes it.
    assert.equal(await dial.finish(await dial.save(review)), "completed");
    const { payment_holds: [hold], booking_occurrences: [visit] } = await dial.snapshot();
    assert.equal(visit.host_date, hold.host_date, "the moved-in visit and the checkout share the host's day");
    assert.deepEqual({ movedIn: await dial.movedIn(), paid: await dial.finishPaying(payer) }, { movedIn: [list[0].email], paid: dial.paidAndBooked });
  });
}

contract(["BOOK-002", "PAY-001"], "a customer let into checkout under a booking limit gets the booking they pay for, whatever was booked that day meanwhile", async t => {
  const dial = await host(t, 15776), { list } = twoVisits(), day = list[0].day;
  await dial.data("/api/app/booking-limits/host", onePerDay, 200, "PUT");
  const first = await dial.checkout(on(day, "11"), "first@example.invalid");
  // A live checkout holds its time, not a place under the limit: others still start and book that day.
  const second = await dial.checkout(on(day, "12"), "second@example.invalid");
  const ordinary = await dial.visit(on(day, "07"));
  assert.deepEqual({ ordinary, first: await dial.finishPaying(first), second: await dial.finishPaying(second) },
    { ordinary: 201, first: dial.paidAndBooked, second: dial.paidAndBooked });
  // The full day still refuses anyone new, before any money.
  assert.equal(await dial.visit(on(day, "05"), "late@example.invalid"), 409);
});

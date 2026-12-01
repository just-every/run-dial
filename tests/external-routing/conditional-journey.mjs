import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { parentOrigin } from "./parent-page.mjs";
import { call, data, origin } from "./runtime.mjs";

const forms = "/api/app/routing-forms";
const publicKey = `q_routing-goal-${"a".repeat(64)}`, privateKey = "q_routing_note_2026";
const thanks = "https://studio.example.test/booked";
const resources = "https://studio.example.test/resources";
const answers = { intent: "consult", size: "12", [publicKey]: "Plan a launch", [privateKey]: "Internal budget notes" };
const equals = (questionKey, value) => ({ questionKey, operator: "equals", value });
const group = (mode, ...conditions) => ({ mode, conditions });
const rule = (id, mode, groups, outcome) => ({ id, mode, groups, outcome });

async function json(request, path, { payload, method = payload ? "POST" : "GET", status = 200 } = {}) {
  const response = await request.fetch(origin + path, { method, headers: { Origin: origin }, ...(payload ? { data: payload } : {}) });
  assert.equal(response.status(), status, `${method} ${path} returned the expected status`);
  return response.json();
}

export async function conditionalJourney(owner, browser, client) {
  const event = await json(owner.request, "/api/app/event-types", { status: 201, payload: {
    slug: "conditional-consult", title: "Conditional consultation", description: "Plan a launch.", durationMinutes: 30,
    color: "#176b5a", locationType: "fixed_link", locationLabel: "Video call", locationValue: "https://meet.example.test/route",
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0,
    bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null,
    questions: [
      { kind: "text", key: publicKey, label: "Booking goal", required: true, options: [] },
      { kind: "text", key: privateKey, label: "Booking note", required: false, private: true, options: [] },
    ],
    postBookingRedirect: { url: "https://studio.example.test/general", fields: ["email"] },
    availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
  } });
  const eventRoute = { kind: "event", eventTypeId: event.id, postBookingRedirect: {
    url: thanks + "?campaign=intake", fields: ["event", "start_time", "name", "utm_source", `answer.${publicKey}`],
  } };
  const form = {
    title: "Find your next step",
    questions: [
      { key: "intent", label: "Intake intent", required: true },
      { key: "size", label: "Team size", required: false },
      { key: publicKey, label: "Intake goal", required: false },
      { key: privateKey, label: "Intake note", required: false },
    ],
    rules: [
      rule("consultation", "all", [
        group("any", equals("intent", "consult"), { questionKey: "intent", operator: "contains", value: "planning" }),
        group("all", { questionKey: "size", operator: "greater_than", value: 9 }, { questionKey: "size", operator: "range", min: 10, max: 20 }),
      ], eventRoute),
      rule("disqualified", "all", [group("any", { questionKey: "intent", operator: "in", values: ["consult", "student"] }, equals("size", "blocked"))], {
        kind: "message", message: "Thanks for your interest. This consultation is for established teams.",
      }),
      rule("resources", "any", [group("all", equals("intent", "resources")), group("all", equals("intent", "guide"))], { kind: "url", url: resources }),
    ],
    fallback: { kind: "message", message: "Thanks. Our team will follow up." },
  };

  const preview = (payload, status = 200) => json(owner.request, forms + "/preview", { status, payload });
  const publish = (payload, status = 201) => json(owner.request, forms, { status, payload });
  assert.equal((await call(forms + "/preview", { form, answers }, 401)).status, 401);
  assert.equal((await publish(form, 400)).error.code, "routing_target_unavailable", "a draft event cannot be published as a route");
  await json(owner.request, `/api/app/event-types/${event.id}/publish`, { payload: {} });
  assert.equal((await publish({ ...form, fallback: { kind: "url", url: "http://studio.example.test" } }, 400)).error.code, "invalid_request");
  assert.equal((await publish({ ...form, fallback: { kind: "url", url: "https://user:pass@studio.example.test" } }, 400)).error.code, "invalid_request");
  const privateRedirect = { ...form, fallback: { ...eventRoute, postBookingRedirect: { url: thanks, fields: [`answer.${privateKey}`] } } };
  for (const result of [await publish(privateRedirect, 400), await preview({ form: privateRedirect, answers }, 400)]) {
    assert.deepEqual(result.error.details, ["fallback.postBookingRedirect.fields.0"], "preview and publish reject private redirect fields");
  }

  const initial = await data("/__fixtures/external-routing/state");
  await preview({ form, answers: {} }, 400);
  const cases = [
    [answers, "consultation", { eventTypeId: event.id, bookingPath: "/book/dial-host/conditional-consult" }],
    [{ intent: "planning call", size: "20" }, "consultation", { eventTypeId: event.id, bookingPath: "/book/dial-host/conditional-consult" }],
    [{ intent: "consult", size: "21" }, "disqualified", { message: form.rules[1].outcome.message }],
    [{ intent: "guide" }, "resources", { redirectUrl: resources }],
    [{ intent: "consult", size: "0x10" }, "disqualified", { message: form.rules[1].outcome.message }],
    [{ intent: "other" }, null, { message: form.fallback.message }],
  ];
  for (const [sample, ruleId, destination] of cases) {
    assert.deepEqual(await preview({ form, answers: sample }), { ruleId, ...destination });
  }
  assert.deepEqual(await data("/__fixtures/external-routing/state"), initial, "preview issues no capability and changes no booking or submission");
  const saved = await publish(form);
  const route = `/api/public/routing/${saved.id}`;
  for (const [sample, , destination] of cases) {
    const door = await data(route);
    assert.deepEqual(Object.keys(door).sort(), ["capability", "id", "questions", "title"], "the visitor receives question presentation only");
    const input = { nonce: door.capability.nonce, answers: sample };
    const result = await data(route + "/submit", input, 201);
    const { submissionId, routeToken, ...liveDestination } = result;
    assert.ok(submissionId);
    assert.deepEqual(liveDestination, destination);
    assert.deepEqual(await data(route + "/submit", input), result, "replay returns the original routing decision");
    if ("bookingPath" in destination) assert.match(routeToken, /^[A-Za-z0-9_-]{43}$/);
  }
  const live = await data("/__fixtures/external-routing/state");
  assert.deepEqual(live.submissions.slice(initial.submissions.length).map(({ ruleId }) => ruleId), cases.map(([, id]) => id));
  assert.equal(live.bookings, initial.bookings, "routing alone never creates a booking");
  assert.equal(live.delivery_outbox, initial.delivery_outbox, "routing alone never queues booking email");

  const operator = await owner.newPage();
  const errors = [];
  operator.on("pageerror", error => errors.push(error.message));
  const editor = await operator.goto(origin + "/app/routing-forms");
  assert.equal(editor.status(), 200);
  assert.equal(new URL(operator.url()).pathname, "/app/routing-forms");
  await expect(operator.getByRole("heading", { name: "Routing forms" })).toBeVisible({ timeout: 20_000 });
  await operator.locator('[data-operator-ready="true"]').waitFor({ timeout: 30_000 }).catch(() => {
    assert.fail(`Routing editor did not hydrate. ${errors.join(" ")}`);
  });
  const chooser = operator.getByRole("combobox", { name: "Routing form", exact: true });
  await expect(chooser).toBeVisible({ timeout: 20_000 });
  await chooser.selectOption(saved.id);
  const previewCard = operator.locator("section").filter({ has: operator.getByRole("heading", { name: "Preview", exact: true }) });
  await previewCard.getByLabel("Intake intent").fill("consult");
  await previewCard.getByLabel("Team size").fill("12");
  await previewCard.getByRole("button", { name: "Test answers" }).click();
  await expect(previewCard.getByRole("status")).toContainText("Matched rule 1");
  await expect(previewCard.getByRole("status")).toContainText(event.title);
  await expect(previewCard.getByRole("status")).toContainText(thanks);
  await operator.getByRole("button", { name: "Move rule 2 up" }).click();
  await previewCard.getByRole("button", { name: "Test answers" }).click();
  await expect(previewCard.getByRole("status")).toContainText(form.rules[1].outcome.message);
  await operator.getByRole("button", { name: "Move rule 1 down" }).click();
  await operator.getByRole("button", { name: "Save changes" }).click();
  await expect(operator.getByText("Changes saved.")).toBeVisible();
  await expect(operator.getByRole("link", { name: "Open public form" })).toHaveAttribute("href", `/routing/${saved.id}`);

  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: client() });
  try {
    const page = await visitor.newPage();
    let beforeRedirect;
    await page.route("https://studio.example.test/**", async request => {
      beforeRedirect = await data("/__fixtures/external-routing/state");
      await request.fulfill({ contentType: "text/html", body: "<h1>Destination reached</h1>" });
    });
    const path = `/routing/${saved.id}`;
    const html = await call(path);
    assert.equal(html.headers.get("referrer-policy"), "no-referrer");
    assert.ok((await html.text()).includes(form.title), "the hosted intake renders its questions in the initial document");
    await call("/routing/01K00000000000000000000999", undefined, 404);

    for (const [intent, message] of [["student", form.rules[1].outcome.message], ["other", form.fallback.message]]) {
      await page.goto(origin + path);
      await page.getByLabel("Intake intent").fill(intent);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("status")).toHaveText(message);
    }
    await page.goto(origin + path);
    await page.getByLabel("Intake intent").fill("guide");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(resources);
    assert.equal(beforeRedirect.bookings, initial.bookings, "a website route creates no booking");

    await page.goto(origin + path + "?utm_source=conference&arbitrary=discard");
    for (const [label, value] of [["Intake intent", answers.intent], ["Team size", answers.size], ["Intake goal", answers[publicKey]], ["Intake note", answers[privateKey]]]) {
      await page.getByLabel(label).fill(value);
    }
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(url => url.pathname === "/book/dial-host/conditional-consult");
    const booking = new URL(page.url());
    assert.deepEqual([...booking.searchParams.keys()].sort(), ["routing", "utm_source"], "intake answers stay off the booking URL");
    const refreshedSelection = url => url.pathname.endsWith("/conditional-consult/selection") && url.searchParams.has("nonce");
    const releaseRefresh = Promise.withResolvers();
    await page.route(refreshedSelection, async interception => {
      await releaseRefresh.promise;
      await interception.continue();
    }, { times: 1 });
    const editedGoal = "Plan a launch with the team";
    try {
      await page.locator(".pb-slot-button").first().click();
      await expect(page.getByLabel("Booking goal")).toHaveValue(answers[publicKey], { timeout: 20_000 });
      await expect(page.getByLabel("Booking note")).toHaveValue(answers[privateKey]);
      await page.getByLabel("Booking goal").fill(editedGoal);
    } finally {
      releaseRefresh.resolve();
    }
    await page.getByLabel("Name", { exact: true }).fill("River Lane");
    await page.getByLabel("Email", { exact: true }).fill("river@dial.test");
    let confirmation, payload, confirmationStatus;
    await page.route("**/api/public/book/dial-host/conditional-consult/confirm", async interception => {
      // Read the native response before releasing it to the browser, which navigates away immediately.
      const response = await interception.fetch();
      confirmationStatus = response.status();
      confirmation = await response.json();
      payload = interception.request().postDataJSON();
      await interception.fulfill({ response });
    });
    await page.getByRole("button", { name: "Confirm booking", exact: true }).click();
    await page.waitForURL(url => url.origin + url.pathname === thanks);
    assert.equal(confirmationStatus, 201);
    const target = new URL(page.url());
    assert.deepEqual([...target.searchParams.keys()].sort(), [`answer.${publicKey}`, "campaign", "event", "name", "start_time", "utm_source"].sort());
    assert.equal(target.searchParams.get("utm_source"), "conference");
    assert.equal(target.searchParams.get("name"), "River Lane");
    assert.equal(target.searchParams.get(`answer.${publicKey}`), editedGoal);
    assert.equal(target.searchParams.get("event"), event.title);
    assert.equal(Date.parse(target.searchParams.get("start_time")), Date.parse(payload.startAt));
    assert.equal(beforeRedirect.bookings, initial.bookings + 1, "the booking was committed before browser navigation");
    assert.equal(beforeRedirect.submissions.at(-1).ruleId, "consultation");

    const replay = await data("/api/public/book/dial-host/conditional-consult/confirm", payload);
    assert.equal(replay.postBookingRedirectUrl, confirmation.postBookingRedirectUrl);
    const other = "/api/public/book/dial-host/route-consult";
    const slot = (await data(other + "/availability")).slots[0].startAt;
    const selected = await data(other + "/selection", { startAt: slot, inviteeTimezone: "UTC" }, 201);
    const refused = await data(other + "/confirm", {
      routeToken: payload.routeToken, nonce: selected.nonce, startAt: slot, inviteeTimezone: "UTC",
      name: "Other visitor", email: "other@dial.test", answers: {},
    }, 409);
    assert.equal(refused.error.code, "invalid_routing_handoff", "a route handoff cannot configure a different event");
    assert.equal((await data("/__fixtures/external-routing/state")).bookings, initial.bookings + 1);

    await json(owner.request, `/api/app/event-types/${event.id}/approval`, { method: "PUT", payload: { required: true, windowHours: 24 } });
    await page.goto(origin + path);
    await page.getByLabel("Intake intent").fill("consult");
    await page.getByLabel("Team size").fill("12");
    await page.getByLabel("Intake goal").fill("Approval journey");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.locator(".pb-slot-button").first().click();
    await page.getByLabel("Name", { exact: true }).fill("Approval guest");
    await page.getByLabel("Email", { exact: true }).fill("approval-guest@dial.test");
    await page.getByRole("button", { name: "Request booking", exact: true }).click();
    const refresh = page.getByRole("button", { name: "Check approval status" });
    await expect(refresh).toBeEnabled({ timeout: 30_000 });
    assert.equal(confirmationStatus, 202);
    assert.equal(confirmation.postBookingRedirectUrl, undefined);
    assert.equal((await data("/__fixtures/external-routing/state")).bookings, initial.bookings + 1);
    const managePath = new URL(page.url()).pathname.replace("/manage/", "/api/public/manage/");
    assert.equal((await data(managePath + "?approvalCompletion=1")).postBookingRedirectUrl, undefined);
    const [request] = await json(owner.request, "/api/app/booking-approvals");
    await json(owner.request, `/api/app/booking-approvals/${request.id}/decision`, { payload: { decision: "approve" } });
    const ordinary = await data(managePath);
    assert.equal(ordinary.postBookingRedirectUrl, undefined);
    assert.equal((await data(new URL(ordinary.manageUrl).pathname.replace("/manage/", "/api/public/manage/") + "?approvalCompletion=1")).postBookingRedirectUrl, undefined);
    await refresh.click();
    await page.waitForURL(url => url.origin + url.pathname === thanks);
    assert.equal(new URL(page.url()).searchParams.get("name"), "Approval guest");
    assert.equal(beforeRedirect.bookings, initial.bookings + 2, "approval commits before browser navigation");

    await json(owner.request, `/api/app/event-types/${event.id}/approval`, { method: "PUT", payload: { required: false, windowHours: 24 } });
    await json(owner.request, "/api/app/embed-settings", { method: "PUT", payload: { allowedOrigins: [parentOrigin] } });
    const door = await data(route);
    const embeddedRoute = await data(route + "/submit", { nonce: door.capability.nonce, answers }, 201);
    const embedQuery = new URLSearchParams({ slug: event.slug, routing: embeddedRoute.routeToken });
    await page.goto(`${parentOrigin}/embedded-booking?${embedQuery}`);
    const frame = page.frameLocator("iframe");
    await frame.locator(".pb-slot-button").first().click();
    await frame.getByLabel("Booking goal").fill("Embedded consultation");
    await frame.getByLabel("Name", { exact: true }).fill("Embedded guest");
    await frame.getByLabel("Email", { exact: true }).fill("embedded-guest@dial.test");
    await frame.getByRole("button", { name: "Confirm booking", exact: true }).click();
    await page.waitForURL(url => url.origin + url.pathname === thanks);
    const embedDestination = new URL(page.url());
    assert.deepEqual([...embedDestination.searchParams.keys()].sort(), [`answer.${publicKey}`, "campaign", "event", "name", "start_time"].sort());
    assert.equal(embedDestination.searchParams.get("name"), "Embedded guest");
    assert.equal(beforeRedirect.bookings, initial.bookings + 3);
    await page.goto(parentOrigin);
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("dial:booked"))), { bookingReference: confirmation.bookingReference });
  } finally {
    await visitor.close();
    await operator.close();
  }
}

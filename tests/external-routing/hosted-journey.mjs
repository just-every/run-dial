import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { confirmAuthLink, localMagicLink } from "../auth-client.mjs";
import { auditor } from "../booking-axe/audit.mjs";
import { call, data, origin } from "./runtime.mjs";

const ownerPath = "/app/intake-forms";
const formTitle = "Find your planning session";
const fallback = "Thanks for your interest. Please contact the planning team.";
const goal = "Review the account transition";
const inviteeEmail = "intake-visitor@example.test";
const state = () => data("/__fixtures/external-routing/state");

export async function hostedIntakeJourney(browser, client, eventId, foreignFormId) {
  const owner = await browser.newContext({ extraHTTPHeaders: client() });
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, extraHTTPHeaders: client() });
  try {
    await call("/api/auth/magic-links", { email: "operator@dial.test" }, 202);
    const link = await localMagicLink(origin);
    const signedIn = await confirmAuthLink(link.developmentLink);
    assert.equal(signedIn.status, 303);
    const [name, value] = signedIn.headers.get("set-cookie").split(";")[0].split("=");
    await owner.addCookies([{ name, value, url: origin, httpOnly: true }]);

    const anonymous = await guest.request.get(origin + ownerPath, { maxRedirects: 0 });
    assert.equal(anonymous.status(), 302);
    assert.equal((await guest.request.post(origin + "/api/app/routing-forms", { data: {} })).status(), 401);

    const editor = await owner.newPage();
    await editor.goto(origin + "/app");
    await expect(editor.locator('[data-operator-ready="true"]')).toBeVisible({ timeout: 90_000 });
    await editor.getByRole("link", { name: "Intake forms", exact: true }).click();
    await expect(editor).toHaveURL(origin + ownerPath);
    await editor.getByLabel("Form title", { exact: true }).fill(formTitle);
    await editor.getByLabel("Question 1", { exact: true }).fill("What do you need?");
    await editor.getByRole("button", { name: "Add question", exact: true }).click();
    await editor.getByLabel("Question 2", { exact: true }).fill("What is your goal?");
    await editor.getByRole("button", { name: "Add route", exact: true }).click();
    await editor.getByLabel("Exactly matches").fill("Consultation");
    await editor.getByLabel("Send to event").selectOption(eventId);
    await editor.getByRole("button", { name: "Map an answer", exact: true }).click();
    await editor.getByLabel("Copy answer from").selectOption({ label: "What is your goal?" });
    await editor.getByLabel("Into booking question").selectOption({ label: "Goal of the call" });
    await editor.getByLabel("Message when no route matches").fill(fallback);
    await editor.getByLabel("Carry hidden UTM parameters into the booking").check();
    const published = editor.waitForResponse(response => response.url() === origin + "/api/app/routing-forms" && response.request().method() === "POST");
    await editor.getByRole("button", { name: "Publish form", exact: true }).click();
    const publication = await published;
    assert.equal(publication.status(), 201, publication.ok() ? undefined : await publication.text());
    await editor.getByText("Intake form published.", { exact: true }).waitFor();
    const publicLink = editor.locator('a[href*="/intake/"]');
    const url = new URL(await publicLink.getAttribute("href"));
    assert.equal(url.origin, origin);
    assert.match(url.pathname, /^\/intake\/[0-9A-Z]{26}$/);
    const id = url.pathname.split("/").at(-1);
    const door = `/api/public/routing/${id}`;
    assert.equal((await guest.request.put(origin + `/api/app/routing-forms/${id}`, { data: {} })).status(), 401);
    await call("/intake/invalid", undefined, 404);
    await call(`/intake/${foreignFormId}`, undefined, 404);
    await publishLegacyForm(owner, eventId);
    const ssr = await call(url.pathname);
    assert.equal(ssr.headers.get("referrer-policy"), "no-referrer");
    assert.equal(ssr.headers.get("cache-control"), "no-store");
    assert.equal(ssr.headers.get("set-cookie"), null);
    assert.match(await ssr.text(), /What do you need\?/);
    const projection = await data(`${door}/form`);
    assert.equal(projection.carryUtm, true);
    assert.equal(projection.questions[0].required, true);
    assert.ok(!Object.hasOwn(projection, "rules") && !Object.hasOwn(projection, "capability"));

    const page = await guest.newPage();
    const before = await state();
    await page.goto(url.href);
    await expect(page.getByRole("heading", { name: formTitle })).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByLabel("What do you need?")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Answer “What do you need?” to continue.", { exact: true })).toBeVisible();
    await expect(page.locator('iframe[src="/api/public/analytics/frame"]')).toHaveCount(0);
    assert.equal((await state()).submissions.length, before.submissions.length);

    // An edit invalidates pending capabilities and leaves the share URL intact.
    const pending = await data(door);
    await editor.getByLabel("Message when no route matches").fill(`${fallback} We can help.`);
    await editor.getByRole("button", { name: "Publish changes", exact: true }).click();
    await editor.getByText("Changes published.", { exact: true }).waitFor();
    assert.equal(await publicLink.getAttribute("href"), url.href);
    const answerKey = projection.questions[0].key;
    const submit = (nonce, answer, status) => call(`${door}/submit`, { nonce, answers: { [answerKey]: answer } }, status);
    await submit(pending.capability.nonce, "Consultation", 409);
    const foreign = await data(`/api/public/routing/${foreignFormId}`);
    await submit(foreign.capability.nonce, "Consultation", 404);
    await submit("x".repeat(43), "Consultation", 404);
    const expired = await data(door);
    await call("/__fixtures/external-routing/expire", {}, 204);
    await submit(expired.capability.nonce, "Consultation", 410);
    assert.equal((await state()).submissions.length, before.submissions.length);

    const live = await data(door);
    await call("/__fixtures/external-routing/goal-kind", { id: eventId, kind: "phone" }, 204);
    const staleDestination = await call(`${door}/submit`, {
      nonce: live.capability.nonce, answers: { [answerKey]: "Consultation", [projection.questions[1].key]: goal },
    }, 409);
    assert.equal((await staleDestination.json()).error.code, "routing_target_unavailable");
    assert.deepEqual((await state()).submissions, before.submissions);
    await call("/__fixtures/external-routing/goal-kind", { id: eventId, kind: "text" }, 204);

    await page.getByLabel("What do you need?").fill("Something else");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("link", { name: "Reload form", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Reload form", exact: true }).click();
    await page.getByLabel("What do you need?").fill("Something else");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText(`${fallback} We can help.`);
    const unmatched = await state();
    assert.equal(unmatched.submissions.length, before.submissions.length + 1);
    assert.equal(unmatched.submissions.at(-1).state, "disqualified");
    assert.equal(unmatched.bookings, before.bookings);

    assert.equal((await owner.request.put(origin + "/api/app/analytics", { data: { ga4MeasurementId: "G-INTAKE123" } })).status(), 200);
    const recorded = [], vendor = [];
    await guest.exposeBinding("captureIntakeAnalytics", (_, event) => recorded.push(event));
    await guest.addInitScript(() => {
      globalThis.window.addEventListener("message", ({ data }) => {
        if (data?.type === "dial:analytics-event") void globalThis.window.captureIntakeAnalytics({ event: data.event, page: data.pageLocation });
      });
    });
    await guest.route("https://**/*", route => {
      vendor.push(route.request().url());
      return route.fulfill({ contentType: "application/javascript", body: "" });
    });
    const submitStatuses = [];
    let originalAnswers;
    await guest.route(`**${door}/submit`, async route => {
      const payload = route.request().postDataJSON();
      const response = await route.fetch();
      submitStatuses.push(response.status());
      if (submitStatuses.length === 1) {
        originalAnswers = payload;
        await route.abort("failed");
      } else {
        assert.deepEqual(payload, originalAnswers);
        await route.fulfill({ response });
      }
    });
    url.searchParams.set("utm_source", "conference");
    url.searchParams.set("gclid", "synthetic-intake-google");
    url.searchParams.set("li_fat_id", "synthetic-intake-linkedin");
    url.searchParams.set("unmapped", "never-forward");
    await page.goto(url.href);
    await expect.poll(() => recorded.filter(item => item.page === origin + url.pathname)).toEqual([
      { event: "page_view", page: origin + url.pathname },
    ]);
    await page.reload();
    await page.getByLabel("What do you need?").fill("Consultation");
    await page.getByLabel("What is your goal?").fill(goal);
    await auditor(page, 390, [])("hosted-intake");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page).toHaveURL(/\/book\/dial-host\/route-consult\?/);
    assert.deepEqual(submitStatuses, [201, 200]);
    assert.deepEqual([...new URL(page.url()).searchParams.keys()].sort(), ["gclid", "intake", "li_fat_id", "utm_source"]);
    const matched = await state();
    assert.equal(matched.submissions.length, unmatched.submissions.length + 1);
    assert.equal(matched.submissions.at(-1).state, "matched");
    assert.equal(matched.bookings, unmatched.bookings);
    await submit(originalAnswers.nonce, "Different answers", 409);
    assert.equal((await state()).submissions.length, matched.submissions.length);

    const draftMatchesPage = () => page.evaluate(expected => {
      const draft = JSON.parse(sessionStorage.getItem("dial:booking-recovery") ?? "null");
      return {
        answer: draft?.answers?.q_goal === expected,
        reference: Boolean(draft?.intake && draft.intake === new URL(globalThis.location.href).searchParams.get("intake")),
      };
    }, goal);
    assert.deepEqual(await draftMatchesPage(), { answer: true, reference: true });
    await page.locator(".pb-slot-button").first().click();
    await page.waitForFunction(() => globalThis.location.pathname.endsWith("/details"));
    assert.deepEqual(await draftMatchesPage(), { answer: true, reference: true });
    const mappedQuestion = page.getByLabel("Goal of the call", { exact: true });
    await expect(mappedQuestion).toBeEnabled({ timeout: 30_000 });
    await expect(mappedQuestion).toHaveValue(goal, { timeout: 30_000 });
    assert.ok(!page.url().includes(encodeURIComponent(goal)));
    await page.getByLabel("Name", { exact: true }).fill("Intake Visitor");
    await page.getByLabel("Email", { exact: true }).fill(inviteeEmail);
    const confirmed = page.waitForResponse(response => response.url().endsWith("/confirm") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Confirm booking", exact: true }).click();
    const receipt = await confirmed;
    assert.equal(receipt.status(), 201);
    assert.deepEqual(receipt.request().postDataJSON().clickIds, { gclid: "synthetic-intake-google", li_fat_id: "synthetic-intake-linkedin" });
    const { bookingReference } = await receipt.json();
    await expect(page.getByRole("heading", { name: "Booking confirmed.", exact: true })).toBeVisible();
    assert.equal(await page.evaluate(() => sessionStorage.getItem("dial:booking-recovery")), null);
    assert.equal((await guest.cookies()).length, 0);
    assert.equal((await state()).submissions.length, matched.submissions.length);
    await editor.goto(`${origin}/app/bookings/${bookingReference}`);
    await expect(editor.getByText(`Goal of the call: ${goal}`, { exact: true })).toBeVisible();
    await expect(editor.getByText("utm_source: conference", { exact: true })).toBeVisible();
    assert.equal(recorded.filter(item => item.event === "page_view" && item.page === origin + url.pathname).length, 1);
    assert.equal(recorded.filter(item => item.event === "slot_selected").length, 1);
    assert.equal(recorded.filter(item => item.event === "booking_confirmed").length, 1);
    assert.ok(vendor.length > 0);
    assert.ok(vendor.every(request => request === "https://www.googletagmanager.com/gtag/js?id=G-INTAKE123"));
    await page.goto(origin + "/privacy");
    await expect(page.getByText(/intake and booking pages use Google Analytics/)).toBeVisible();
  } finally {
    await Promise.all([owner.close(), guest.close()]);
  }
}

async function publishLegacyForm(owner, eventId) {
  const formsUrl = origin + "/api/app/routing-forms";
  const form = {
    title: "Existing API routing form",
    questions: [{ key: "goal", label: "Your goal", required: true }],
    rules: [{ id: "plan", questionKey: "goal", equals: "Plan", eventTypeId: eventId }],
    defaultMessage: "Please contact the host.",
  };
  const created = await owner.request.post(formsUrl, { data: form });
  assert.equal(created.status(), 201);
  const { id, updatedAt } = await created.json();
  const door = `/api/public/routing/${id}`;
  const { capability } = await data(door);
  const before = await state();
  const hosted = { ...form, hosted: { carryUtm: false } };
  const invalid = { ...hosted, rules: [{ ...form.rules[0], bookingMappings: [{ questionKey: "goal", bookingKey: "missing" }] }] };
  const invalidUpdate = await owner.request.put(`${formsUrl}/${id}`, { data: { updatedAt, form: invalid } });
  assert.equal(invalidUpdate.status(), 400);
  assert.equal((await invalidUpdate.json()).error.code, "routing_mapping_invalid");
  await call(`/intake/${id}`, undefined, 404);

  const published = await owner.request.put(`${formsUrl}/${id}`, { data: { updatedAt, form: hosted } });
  assert.equal(published.status(), 200);
  const stale = await call(`${door}/submit`, { nonce: capability.nonce, answers: { goal: "Plan" } }, 409);
  assert.equal((await stale.json()).error.code, "routing_form_changed");
  assert.deepEqual((await state()).submissions, before.submissions);
  const opened = await data(door);
  assert.equal(opened.revision, (await data(`${door}/form`)).revision);
}

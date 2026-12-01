import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { completeEmptyWorkspace } from "../tests/booking-axe/first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({ headless: true });
try {
  const owner = await browser.newContext(), visitor = await browser.newContext();
  const headers = { Origin: origin };
  async function call(path, { data, method = data ? "POST" : "GET", status = 200 } = {}) {
    const response = await owner.request.fetch(origin + path, { method, headers, data, maxRedirects: 0 });
    assert.equal(response.status(), status, `${method} ${path}`);
    return status === 303 ? undefined : response.json();
  }

  await call("/auth/bootstrap", { status: 303, data: {
    token: "dial-test-only-setup-token-at-least-32", displayName: "Team owner", returnTo: "/setup",
  } });
  await completeEmptyWorkspace(owner, origin);
  const { eventId } = await call("/__fixtures/setup", { data: {} });
  const profile = await call("/api/app/profile");
  const { name, title, biography, timezone, focusAreas, socialProof } = profile;
  const setHost = (handle, status = 200) => call("/api/app/profile", {
    method: "PATCH", status, data: { name, title, biography, timezone, focusAreas, socialProof, handle },
  });

  async function createEvent(slug, title, { listed = true, state = "published" } = {}) {
    const event = await call("/api/app/event-types", { status: 201, data: {
      slug, title, listed, description: "A conversation with the host.", durationMinutes: 30, color: "#176b5a",
      locationType: "fixed_link", locationLabel: "Online", locationValue: "https://meeting.example.test/host-only-room",
      alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90,
      beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [],
      availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
    } });
    if (state !== "draft") await call(`/api/app/event-types/${event.id}/publish`, { data: {} });
    if (state === "disabled") await call(`/api/app/event-types/${event.id}/disable`, { data: {} });
    return event;
  }
  const unlisted = await createEvent("by-invitation", "By invitation", { listed: false });
  await createEvent("draft-team-event", "Draft team event", { state: "draft" });
  await createEvent("disabled-team-event", "Disabled team event", { state: "disabled" });
  const other = await createEvent("other-team-event", "Other team event");
  await createEvent("personal-team-test", "Independent event");

  for (const path of ["/book/team/consulting", "/api/public/teams/consulting"]) {
    assert.equal((await visitor.request.get(origin + path)).status(), 404);
  }
  assert.equal((await visitor.request.get(origin + "/api/app/teams")).status(), 401);
  assert.equal((await visitor.request.post(origin + "/api/app/teams", {
    headers, data: { name: "Consulting", handle: "consulting", eventTypeIds: [eventId] },
  })).status(), 401);
  const integration = await call("/api/app/api-credentials", { status: 201, data: {
    name: "Team integration test", scopes: ["event-types:manage"], expiresAt: new Date(Date.now() + 86400000).toISOString(),
  } });
  const apiHeaders = { Authorization: `Bearer ${integration.secret}`, "Idempotency-Key": "synthetic-team-api-create" };
  const created = await visitor.request.post(origin + "/api/v1/teams", {
    headers: apiHeaders, data: { name: "Integration team", eventTypeIds: [eventId] },
  });
  assert.equal(created.status(), 201);
  const apiTeam = await created.json();
  assert.deepEqual(apiTeam.eventTypeIds, [eventId]);
  assert.equal(Object.hasOwn(apiTeam, "handle"), false, "the versioned API keeps its response shape");
  const listed = await visitor.request.get(origin + "/api/v1/teams", { headers: apiHeaders });
  assert.equal(listed.status(), 200);
  assert.deepEqual((await listed.json()).data, [apiTeam]);

  const legacy = await call("/api/app/teams", { status: 201, data: { name: "Workshop", eventTypeIds: [other.id] } });
  assert.equal(legacy.handle, null);
  const beforeInvalid = await call("/api/app/teams");
  await call("/api/app/teams", { status: 400, data: {
    name: "Invalid public handle", handle: "consulting\n", eventTypeIds: [eventId],
  } });
  assert.deepEqual(await call("/api/app/teams"), beforeInvalid);

  await setHost("team");
  const guest = await visitor.newPage();
  const pageErrors = [];
  guest.on("pageerror", error => pageErrors.push(error.message));
  assert.equal((await guest.goto(origin + "/book/team/by-invitation")).status(), 200);
  await expect(guest.getByRole("heading", { name: unlisted.title, exact: true })).toBeVisible();
  assert.equal((await guest.goto(origin + "/book/team/Invalid_Handle")).status(), 404);
  const conflict = await call("/api/app/teams", { status: 409, data: {
    name: "Consulting", handle: "consulting", eventTypeIds: [eventId],
  } });
  assert.equal(conflict.error.code, "team_page_namespace_in_use");
  await setHost(profile.handle);
  await call("/api/app/teams/" + legacy.id, { method: "PUT", data: {
    name: legacy.name, handle: "workshop", eventTypeIds: legacy.eventTypeIds,
  } });

  const app = await owner.newPage();
  app.on("pageerror", error => pageErrors.push(error.message));
  assert.equal((await app.goto(origin + "/app/event-types")).status(), 200);
  const form = app.getByRole("form", { name: "Team booking pages" });
  await form.getByLabel("Team name").fill("Consulting");
  await form.getByLabel("Public handle").fill("consulting");
  for (const event of ["A focused introduction", "By invitation", "Draft team event", "Disabled team event"]) {
    await form.getByRole("checkbox", { name: new RegExp(event) }).check();
  }
  await form.getByRole("button", { name: "Create team", exact: true }).click();
  await expect(app.getByRole("status").filter({ hasText: "Team booking page saved." })).toBeVisible();
  const teamLink = app.getByRole("link", { name: "Open team booking page" });
  await expect(teamLink).toHaveAttribute("href", "/book/team/consulting");
  await expect(app.getByLabel("Shareable link")).toHaveValue(origin + "/book/team/consulting");

  const projectionResponse = await visitor.request.get(origin + "/api/public/teams/consulting");
  assert.equal(projectionResponse.headers()["cache-control"], "no-store");
  const projection = await projectionResponse.json();
  assert.deepEqual(projection, {
    team: { name: "Consulting", handle: "consulting" }, hostHandle: profile.handle,
    eventTypes: [{
      slug: "intro", title: "A focused introduction",
      description: "Thirty minutes to talk through your goals and choose a useful next step.", durationMinutes: 30,
    }],
  });
  await teamLink.click();
  await expect(app.getByRole("heading", { name: "Consulting", exact: true })).toBeVisible();
  const document = await guest.goto(origin + "/book/team/consulting");
  assert.equal(document.status(), 200);
  assert.match(await document.text(), /<h1>Consulting<\/h1>/, "the initial document includes the team name");
  await expect(guest.getByRole("main").getByRole("heading", { level: 3 })).toHaveText(["A focused introduction"]);
  const sessionLink = guest.getByRole("link", { name: "View session" });
  await expect(sessionLink).toHaveAttribute("href", `/book/${profile.handle}/intro`);
  await sessionLink.click();
  await expect(guest).toHaveURL(origin + `/book/${profile.handle}/intro`);
  await expect(guest.getByRole("heading", { name: "A focused introduction", exact: true })).toBeVisible();
  await expect(guest.locator(".pb-slot-button").first()).toBeVisible();

  assert.equal((await guest.goto(origin + `/book/${profile.handle}/${unlisted.slug}`)).status(), 200);
  await expect(guest.getByRole("heading", { name: unlisted.title, exact: true })).toBeVisible();
  await expect(guest.locator(".pb-slot-button").first()).toBeVisible();
  assert.equal((await guest.goto(origin + "/book/team/workshop")).status(), 200);
  await expect(guest.getByRole("main").getByRole("heading", { level: 3 })).toHaveText(["Other team event"]);
  assert.equal((await guest.goto(origin + "/book/team/unknown-handle")).status(), 404);
  assert.equal((await guest.goto(origin + "/book/team/Invalid_Handle")).status(), 404);

  const duplicate = await call("/api/app/teams", { status: 409, data: {
    name: "Duplicate", handle: "consulting", eventTypeIds: [other.id],
  } });
  assert.equal(duplicate.error.code, "team_handle_taken");
  assert.equal((await setHost("team", 409)).error.code, "team_page_namespace_in_use");

  await app.goto(origin + "/app/event-types");
  const selector = app.getByLabel("Team", { exact: true });
  await selector.selectOption({ label: "Consulting (consulting)" });
  await form.getByRole("checkbox", { name: /A focused introduction/ }).uncheck();
  const { promise: finishSave, resolve: releaseSave } = Promise.withResolvers();
  await app.route("**/api/app/teams/*", async route => {
    await finishSave;
    await route.continue();
  }, { times: 1 });
  await form.getByRole("button", { name: "Save team", exact: true }).click();
  try {
    await expect(selector).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(app.getByRole("status").filter({ hasText: "Team booking page saved." })).toBeVisible();
  assert.equal((await guest.goto(origin + "/book/team/consulting")).status(), 200);
  await expect(guest.getByText("No sessions are currently open.")).toBeVisible();
  assert.equal((await visitor.request.get(origin + `/book/${profile.handle}/intro`)).status(), 200);
  await form.getByLabel("Public handle").clear();
  await form.getByRole("button", { name: "Save team", exact: true }).click();
  await expect(app.getByRole("status").filter({ hasText: "Team saved." })).toBeVisible();
  await expect(teamLink).toHaveCount(0);
  assert.equal((await guest.goto(origin + "/book/team/consulting")).status(), 404);
  assert.deepEqual(pageErrors, []);
  console.log("Team booking page creation, editing, visibility, direct links and public 404s passed.");
} finally {
  await browser.close();
}

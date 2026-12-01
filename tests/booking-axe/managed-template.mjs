import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const headers = { Origin: origin };
const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic"] });
try {
  const owner = await browser.newContext();
  const bootstrap = await owner.request.post(origin + "/auth/bootstrap", {
    headers, maxRedirects: 0,
    data: { token: "dial-test-only-setup-token-at-least-32", displayName: "Template workspace owner", returnTo: "/setup" },
  });
  assert.equal(bootstrap.status(), 303);
  await completeEmptyWorkspace(owner, origin);
  const created = await owner.request.post(origin + "/api/app/event-types", { headers, data: {
    slug: "project-consultation", title: "Project consultation", description: "Discuss the project.",
    durationMinutes: 30, color: "#176b5a", locationType: "fixed_link", locationLabel: "Meeting room",
    locationValue: "https://meet.example.test/project", listed: true, alternativeRequestsEnabled: false,
    slotIncrementMinutes: 30, minimumNoticeMinutes: 0, bookingHorizonDays: 90, beforeBufferMinutes: 0,
    afterBufferMinutes: 0, hostDayBookingLimit: null, questions: [], hours: { uses: "own", windows: [] },
  } });
  assert.equal(created.status(), 201);
  const event = await created.json();
  const page = await owner.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${origin}/app/event-types/${event.id}`);
  await page.getByText("Managed event template", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Price and payment", exact: true }).check();
  await page.getByRole("checkbox", { name: "Template workspace owner", exact: true }).check();
  await page.getByRole("button", { name: "Distribute template", exact: true }).click();
  await expect(page.getByText("Distributed to 1 operator.")).toBeVisible();
  await page.getByRole("link", { name: "Open copy for Template workspace owner" }).click();
  await expect(page.getByText(/Locked by the managed template/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Length", exact: true })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Description" })).toBeEditable();
  await page.getByRole("link", { name: /Advanced settings/ }).click();
  await page.getByRole("button", { name: /Price and payment/ }).click();
  await expect(page.getByRole("textbox", { name: "Price (USD)" })).toBeDisabled();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

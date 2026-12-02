import { hoursJourney } from "./hours.mjs";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { evidencePath } from "../../scripts/evidence-path.mjs";
import { clipboardJourney, securityJourney } from "./sharing.mjs";
import { activityJourney } from "./activity.mjs";
import { overviewHealth } from "./health.mjs";
import { deletedEventRecovery } from "./readiness.mjs";
import { calendarOptionalJourney } from "./calendar-optional.mjs";
import { localSignIn } from "./local-signin.mjs";

export const installationName = "Ashgrove Commercial Joinery";

const safeRequestPath = url => new URL(url).pathname.replace(/(\/(?:manage|review|alternative-time)\/)[^/]+/g, "$1[redacted]");

export async function hostJourneys(origin, scenario) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--use-mock-keychain", "--password-store=basic"] });
  let scans = 0;
  try {
    {
      const { width, requestsOnly, calendarOptional } = scenario;
      assert.equal((await fetch(origin + "/__host/reset", { method: "POST" })).status, 204);
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: "de-DE", timezoneId: "America/New_York", permissions: ["clipboard-read", "clipboard-write"] });
      const page = await context.newPage();
      const errors = [];
      let hoursOffline = false;
      let step = "public landing";
      const requestSteps = new WeakMap();
      const startedAt = Date.now();
      const observe = surface => {
        surface.on("request", request => requestSteps.set(request, `${step} at ${Date.now() - startedAt}ms`));
        surface.on("pageerror", () => errors.push("Uncaught browser error"));
        surface.on("console", message => {
          const location = message.location().url || surface.url();
          if (message.type() === "error" && !(hoursOffline && message.text() === "Failed to load resource: net::ERR_FAILED" && new URL(location).pathname.startsWith("/api/app/availability-schedules/")) && !/^Failed to load resource: the server responded with a status of 503/.test(message.text())) {
            const entry = "Browser console error: " + message.text().replace(/https?:\/\/[^\s"'<>]+/g, url => safeRequestPath(url)) + ` at ${safeRequestPath(location)} appOrigin=${new URL(location).origin === origin} during ${step}`;
            errors.push(entry); console.log(entry);
          }
          if (/hydration|hydrating|did not match/i.test(message.text())) errors.push("Hydration diagnostic");
        });
        surface.on("response", response => {
          if (response.status() >= 400 && !(response.status() === 503 && new URL(response.url()).pathname.endsWith("/copy-report"))) errors.push(`Unexpected browser HTTP ${response.status()} ${response.request().method()} ${safeRequestPath(response.url())} (requested during ${requestSteps.get(response.request())}; response during ${step} at ${Date.now() - startedAt}ms)`);
        });
      };
      observe(page); context.on("page", observe);
      const scan = async name => {
        const results = await new AxeBuilder({ page }).analyze();
        assert.deepEqual(results.violations.filter(v => ["serious", "critical"].includes(v.impact)).map(v => v.id), [], name);
        assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth), false, name + " overflow");
        await page.evaluate(() => globalThis.scrollTo(0, 0));
        await page.screenshot({ path: evidencePath(`host-${calendarOptional ? "calendar-optional" : requestsOnly ? "requests" : "published"}-${width}-${name}.png`), fullPage: true, caret: "initial" }); scans++;
      };
      try {
        await page.goto(origin + "/"); assert.equal(await page.locator('a[href^="/book/"]').count(), 0);
        step = "bootstrap"; await page.goto(origin + "/signin");
        // The native details control can open in SSR HTML before React owns it.
        await page.locator('main[data-signin-ready="true"]').waitFor();
        await expect(page.getByLabel("Email address", { exact: true })).toBeEnabled();
        await page.getByText("Set up the first operator", { exact: true }).click();
        await page.getByLabel("Your name", { exact: true }).fill("Fresh owner");
        await page.getByLabel("Setup token", { exact: true }).fill("dial-test-only-setup-token-at-least-32");
        await page.getByRole("button", { name: "Complete setup", exact: true }).click(); await page.waitForURL(origin + "/setup");
        await expect(page.getByRole("list", { name: "First-run checklist" })).toBeVisible();
        assert.equal(await (await page.request.get(origin + "/api/app/profile")).json(), null);
        assert.deepEqual(await (await page.request.get(origin + "/api/app/event-types")).json(), []);
        for (const path of ["/api/app/bookings", "/api/app/availability-requests"]) {
          const response = await page.request.get(origin + path);
          assert.equal(response.status(), 200, `${path} remains callable during first run`);
          assert.deepEqual(await response.json(), [], "fresh native activity lists are empty");
        }
        assert.equal((await (await page.request.get(origin + "/api/app/host-setup")).json()).completedAt, null);
        step = "fresh setup"; await overviewHealth(page, origin, { calendar: "disconnected", mail: "unchecked" }); await scan("fresh");
        step = "private redirect and reload"; await page.goto(origin + "/app/bookings"); await page.waitForURL(origin + "/setup"); await page.reload(); await expect(page.getByRole("list", { name: "First-run checklist" })).toBeVisible();
        step = "sign out"; await page.getByRole("button", { name: "Sign out", exact: true }).filter({ visible: true }).click(); await page.waitForURL(origin + "/signin");
        // Native local outbox/Confirm flow; never persist a capability URL or screenshot it.
        step = "native sign in"; await localSignIn(page, origin);
        step = "profile editor";
        await page.getByRole("link", { name: "Host profile", exact: true }).click();
        await page.getByLabel("Name", { exact: true }).fill("Fresh Host"); await page.getByLabel("Title", { exact: true }).fill("Advisor"); await page.getByLabel("Public handle", { exact: true }).fill("fresh-host"); await page.getByRole("combobox", { name: "Host timezone", exact: true }).fill("UTC"); await page.getByRole("option", { name: "UTC", exact: true }).click(); await page.getByLabel("Biography", { exact: true }).fill("An independently configured host."); await page.getByRole("button", { name: "Save profile", exact: true }).click(); await expect(page.getByRole("button", { name: "Save profile", exact: true })).toBeEnabled();
        step = "connection settings"; await page.goto(origin + "/setup/settings#mail-connection"); await page.getByRole("button", { name: "Check sender", exact: true }).click(); await expect(page.getByText("Mail sender verified.", { exact: true })).toBeVisible();
        if (!requestsOnly && !calendarOptional) {
          await page.getByRole("button", { name: "Connect Google Calendar", exact: true }).click();
          await expect(page.getByRole("combobox", { name: "Destination calendar", exact: true })).toBeVisible();
          await page.getByRole("combobox", { name: "Destination calendar", exact: true }).selectOption("synthetic-calendar"); await page.getByRole("checkbox", { name: "synthetic-calendar (primary) owner", exact: true }).check();
          await page.getByRole("button", { name: "Save calendar selection", exact: true }).click(); await expect(page.getByText("Calendar selection saved. Check the connection to verify it.", { exact: true })).toBeVisible();
          await page.getByRole("button", { name: "Check connection", exact: true }).click(); await expect(page.getByText("Calendar check passed.", { exact: true })).toBeVisible(); await scan("connected-settings");
        }
        await page.goto(origin + "/setup"); await expect(page.locator('[data-step="mail"]')).toContainText("Done"); if (requestsOnly) { await expect(page.locator('[data-step="calendar"]')).toContainText("Optional"); await overviewHealth(page, origin, { calendar: "disconnected", mail: "healthy" }); await scan("mail-without-calendar"); }
        step = "event editor"; await page.getByRole("link", { name: "New event type", exact: true }).first().click();
        const more = page.locator("details").filter({ has: page.locator("summary", { hasText: "More options" }) }); await expect(more).not.toHaveAttribute("open");
        await page.getByLabel("Event name", { exact: true }).fill("First event"); await page.getByLabel("Duration 1 (minutes)", { exact: true }).fill("30");
        assert.equal(await page.getByLabel("Event name", { exact: true }).evaluate(node => Boolean(node.compareDocumentPosition(globalThis.document.querySelector('input[type="number"]')) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING)), true);
        await page.getByRole("combobox", { name: "Location kind", exact: true }).selectOption("phone"); await page.getByLabel("Private link, number, or address", { exact: true }).fill("+1 202 555 0100"); await page.getByRole("button", { name: "Save changes", exact: true }).click();
        assert.equal(await page.getByLabel("Description", { exact: true }).evaluate(node => node.validity.valueMissing), true);
        assert.deepEqual(await (await page.request.get(origin + "/api/app/event-types")).json(), [], "invalid new event creates nothing");
        await page.getByLabel("Description", { exact: true }).fill("A useful first meeting.");
        assert.equal(await page.getByLabel("Duration 1 (minutes)", { exact: true }).evaluate(node => Boolean(node.compareDocumentPosition(globalThis.document.querySelector("select")) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING)), true, "duration precedes location");
        await page.getByRole("combobox", { name: "Question 1 type", exact: true }).selectOption("text");
        await page.getByRole("textbox", { name: "Question 1 label", exact: true }).fill("Meeting goals");
        await page.getByRole("checkbox", { name: "Question 1 is required", exact: true }).uncheck();
        await more.locator("summary").click(); await expect(page.getByLabel("Slug", { exact: true })).toHaveValue("first-event");
        for (const label of ["Minimum notice", "Booking horizon (days)", "Before buffer (minutes)", "After buffer (minutes)", "Host-day cap (optional)", "Colour"]) await expect(more.getByLabel(label, { exact: true })).toBeEnabled();
        await expect(more.getByRole("combobox", { name: "Start increment", exact: true })).toBeEnabled(); await more.locator("summary").click(); await scan("event-form");
        await page.getByRole("button", { name: "Save changes", exact: true }).click(); await page.waitForURL(/\/hours$/);
        const eventId = new URL(page.url()).pathname.split("/").at(-2);
        // New events use your set-once hours. A request-only exception belongs to this event alone.
        const hours = await (await page.request.get(origin + "/api/app/hours")).json();
        assert.equal(hours.events.find(event => event.id === eventId).uses, "yours"); assert.ok(hours.yours);
        await expect(page.getByRole("radio", { name: "Your hours", exact: true })).toBeChecked();
        const chosen = page.waitForResponse(response => new URL(response.url()).pathname === `/api/app/event-types/${eventId}/hours` && response.request().method() === "PUT");
        await page.getByRole("radio", { name: "Its own hours", exact: true }).check(); assert.equal((await chosen).status(), 200);
        if (!requestsOnly) {
          for (const day of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]) {
            const row = page.getByRole("group", { name: day, exact: true });
            if (await row.getByText("Unavailable", { exact: true }).count()) {
              const saved = page.waitForResponse(response => new URL(response.url()).pathname === `/api/app/event-types/${eventId}/availability` && response.request().method() === "PUT");
              await row.getByRole("button", { name: "Add hours", exact: true }).click(); assert.equal((await saved).status(), 200);
            }
          }
        } else {
          const remove = page.getByRole("button", { name: "Remove hours", exact: true });
          for (let left = 20; left && await remove.count(); left--) {
            const saved = page.waitForResponse(response => new URL(response.url()).pathname === `/api/app/event-types/${eventId}/availability` && response.request().method() === "PUT");
            await remove.first().click(); assert.equal((await saved).status(), 200);
          }
        }
        await page.reload(); await expect(page.getByRole("radio", { name: "Its own hours", exact: true })).toBeChecked();
        const storedHours = (await (await page.request.get(origin + `/api/app/event-types/${eventId}`)).json()).availability;
        assert.equal(storedHours.length === 0, requestsOnly, "changed hours persist after a reload without a Save button");
        assert.deepEqual((await (await page.request.get(origin + "/api/app/hours")).json()).yours.windows, hours.yours.windows, "the event's exception leaves your hours unchanged");
        await page.getByRole("button", { name: "Close hours", exact: true }).click();
        await page.waitForURL(/\/setup\/event-types\/[A-Z0-9]{26}$/);
        await page.getByRole("button", { name: "Publish", exact: true }).click();
        const publish = page.getByRole("button", { name: "Publish event", exact: true });
        if (calendarOptional) await expect(page.getByRole("region", { name: "Publish event", exact: true })).toContainText(/does not check external calendar conflicts/i);
        if (requestsOnly) { await expect(publish).toBeDisabled(); await expect(page.getByRole("link", { name: "Add at least one open availability window.", exact: true })).toBeVisible(); }
        await page.getByRole("button", { name: requestsOnly ? "Open requests" : "Publish event", exact: true }).click();
        await expect(page.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
        step = "security probes"; await securityJourney(page, origin, eventId);
        step = "deleted event recovery"; await deletedEventRecovery(browser, context, origin, eventId, requestsOnly);
        step = "clipboard and embeds"; await clipboardJourney({ browser, page, context, origin, eventId, requestsOnly, scan });
        step = "set-once hours";
        await page.goto(origin + "/app/settings/hours");
        await expect(page.getByRole("heading", { name: "Hours", exact: true, level: 1 })).toBeVisible();
        await expect(page.getByRole("switch", { name: "US public holidays", exact: true })).toBeVisible();
        const wordmark = page.locator('[data-operator-ready] [data-rer-name]').filter({ visible: true });
        assert.deepEqual([await wordmark.innerText(), await page.title()], [installationName, installationName]);
        await scan("signed-in");
        if (width === 1440 && !requestsOnly && !calendarOptional) {
          step = "hours follow-up";
          await hoursJourney(page, origin, eventId, offline => { hoursOffline = offline; });
        }
        await page.locator("details").filter({ has: page.locator("summary", { hasText: /^Time off/ }) }).locator("summary").click();
        await expect(page.getByRole("button", { name: "Add time off", exact: true })).toBeVisible();
        step = "completed setup"; await page.goto(origin + "/setup");
        const state = await (await page.request.get(origin + "/api/app/host-setup")).json(); assert.equal(state.steps.find(step => step.id === "copy").done, true);
        if (requestsOnly) { await page.getByText(/Booking configuration/).click(); await expect(page.locator('[data-step="calendar"]')).toContainText("Optional"); await expect(page.locator('[data-step="availability"]')).toContainText("To do"); }
        else { assert.ok(state.steps.every(step => step.done), "published host completes every returned setup step"); await expect(page.getByRole("list", { name: "Booking configuration" })).toBeHidden(); step = "activity"; if (calendarOptional) await calendarOptionalJourney(browser, page, origin, eventId, width, scan); else await activityJourney(page, origin, eventId, scan); }
        await scan("complete"); assert.deepEqual(errors, []);
      } catch (error) {
        await page.screenshot({ path: evidencePath(`host-${calendarOptional ? "calendar-optional" : requestsOnly ? "requests" : "published"}-${width}-failure.png`), fullPage: true, caret: "initial" }).catch(() => {});
        const text = await page.locator("body").innerText().catch(() => "Page body unavailable.");
        const safeText = text.replace(/https?:\/\/[^\s"'<>]+/g, url => safeRequestPath(url));
        throw new Error(`${step}: ${error.message}\nBrowser diagnostics: ${JSON.stringify(errors)}\nPage: ${safeText.slice(0, 2500)}`, { cause: error });
      } finally { await context.close(); }
    }
    console.log(`${scans} host setup axe scans; ${scenario.requestsOnly ? "requests-only" : "published"} journey at ${scenario.width}px.`);
  } finally { await browser.close(); }
}

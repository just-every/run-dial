import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { localMagicLink } from "../auth-client.mjs";
import { checkTextLinkIsolation } from "./text-link-isolation.mjs";
import { origin } from "./runtime.mjs";

const parent = "https://studio.example.test";
const eventNames = ["dial:date-selected", "dial:booked", "dial:rescheduled", "dial:canceled"];
const modes = [
  { key: "floating", label: "Copy floating widget", notice: "Floating widget copied.", triggerRole: "button" },
  { key: "text", label: "Copy popup text link", notice: "Popup text link copied.", triggerRole: "link" },
  { key: "inline", label: "Copy inline code", notice: "Inline embed copied." },
];

async function copySnippets(owner) {
  const page = await owner.newPage();
  await page.goto(origin + "/signin");
  await page.locator('main[data-signin-ready="true"]').waitFor();
  await page.getByLabel("Email address", { exact: true }).fill("operator@dial.test");
  const accepted = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/magic-links" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Send magic link", exact: true }).click();
  assert.equal((await accepted).status(), 202);
  await page.goto((await localMagicLink(origin)).developmentLink);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.waitForURL(url => ["/setup", "/app", "/app/"].includes(url.pathname));

  await owner.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const clear = await owner.request.put(origin + "/api/app/embed-settings", { headers: { Origin: origin }, data: { allowedOrigins: [] } });
  assert.equal(clear.status(), 200);
  await page.goto(origin + "/app/settings#embed-settings");
  const snippets = new Map();
  const card = page.locator("#embed-settings");
  for (const mode of modes) {
    await card.getByRole("button", { name: mode.label, exact: true }).click();
    if (mode.key === "floating") {
      await card.getByLabel("Website address").fill(parent + "/book-a-call");
      await card.getByRole("button", { name: "Allow website and copy", exact: true }).click();
    }
    await card.getByText(mode.notice, { exact: true }).waitFor();
    const snippet = await page.evaluate(() => globalThis.navigator.clipboard.readText());
    assert.ok(snippet.includes(`src="${origin}/embed/dial.js"`), "the copied snippet loads this Dial installation");
    assert.ok(snippet.includes(`data-dial-mode="${mode.key}"`));
    snippets.set(mode.key, snippet);
  }
  await page.close();
  return snippets;
}

async function openEmbed(browser, mode, snippet) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "UTC" });
  const embedLoads = [];
  try {
    const page = await context.newPage();
    const isEmbedEntry = url => url.startsWith(`${origin}/embed/dial.js`) || new URL(url).pathname === "/embed/dial-host/intro";
    page.on("requestfailed", request => {
      if (isEmbedEntry(request.url())) embedLoads.push(request.failure()?.errorText);
    });
    const cookieHeaders = [];
    const checks = [];
    page.on("response", response => {
      if (isEmbedEntry(response.url())) embedLoads.push(`${response.request().resourceType()} ${response.status()}`);
      checks.push(response.headerValue("set-cookie").then(value => { if (value) cookieHeaders.push("Set-Cookie"); }));
    });
    page.on("request", request => {
      checks.push(request.headerValue("cookie").then(value => { if (value) cookieHeaders.push("Cookie"); }));
    });
    const assertCookieFree = async () => {
      await Promise.all(checks);
      assert.deepEqual(cookieHeaders, []);
      assert.deepEqual(await context.cookies(), []);
    };
    let redirects = 0;
    await page.route(`${parent}/**`, async route => {
      if (new URL(route.request().url()).pathname === "/thanks") {
        redirects++;
        await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Thank you</title><h1>Thank you</h1>" });
        return;
      }
      await route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Studio</title><script>
        for (const type of ${JSON.stringify(eventNames)}) {
          window.addEventListener(type, event => {
            const events = JSON.parse(sessionStorage.getItem('studioEvents') || '[]');
            sessionStorage.setItem('studioEvents', JSON.stringify([...events, [type, event.detail]]));
          });
        }
      </script><body>${snippet}</body>` });
    });
    const events = () => page.evaluate(() => JSON.parse(globalThis.sessionStorage.getItem("studioEvents") || "[]"));
    await page.goto(`${parent}/book-a-call`);
    if (mode.triggerRole) {
      const trigger = page.getByRole(mode.triggerRole, { name: "Book a time", exact: true });
      await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
      if (mode.key === "floating") await expect(trigger).toHaveCSS("position", "fixed");
      if (mode.key === "text") await expect(trigger).toHaveAttribute("href", `${origin}/book/dial-host/intro`);
      assert.equal(await page.locator("iframe").count(), 0, "popup loads only when opened");
      await trigger.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await trigger.click();
    }
    const frame = page.frameLocator('iframe[title="Book intro"]');
    await frame.getByRole("heading", { name: "Choose a day and time.", exact: true }).waitFor();
    assert.equal(await frame.locator("html").evaluate(() => globalThis.location.origin), origin);
    assert.equal(new URL(page.url()).origin, parent);
    return { context, page, frame, events, assertCookieFree, redirects: () => redirects };
  } catch (error) {
    await context.close();
    throw new Error(`The ${mode.key} embed did not open (${embedLoads.join(", ")}). ${error.message}`, { cause: error });
  }
}

async function book(frame, mode, prefilled = false) {
  const day = frame.locator(".pb-picker-day").nth(1);
  await day.click();
  const date = await day.getAttribute("data-date");
  await frame.locator(".pb-slot-button").first().click();
  const name = frame.getByLabel("Name", { exact: true });
  if (prefilled) await expect(name).toHaveValue("Visitor from the studio");
  else await name.fill(`Studio visitor ${mode}`);
  await frame.getByLabel("Email", { exact: true }).fill(`studio-${mode}@dial.test`);
  await frame.getByLabel("What would you like to discuss?", { exact: true }).fill("An embedded booking journey");
  await frame.getByRole("button", { name: "Confirm booking", exact: true }).click();
  return date;
}

async function lifecycle(browser, mode, snippet) {
  const { context, page, frame, events, assertCookieFree, redirects } = await openEmbed(browser, mode, snippet);
  try {
    const date = await book(frame, mode.key);
    await frame.getByRole("heading", { name: "Booking confirmed.", exact: true }).waitFor();
    await frame.getByRole("link", { name: "Manage booking", exact: true }).click();
    await frame.getByRole("button", { name: "Reschedule booking", exact: true }).click();
    await frame.locator(".pb-picker-day").nth(1).click();
    await frame.locator(".pb-slot-button").first().click();
    await frame.getByRole("button", { name: "Confirm reschedule", exact: true }).click();
    await frame.getByText("Your booking has been rescheduled.", { exact: true }).waitFor();
    await frame.getByRole("button", { name: "Cancel booking", exact: true }).click();
    await frame.getByRole("button", { name: "Confirm cancellation", exact: true }).click();
    await frame.getByText("This booking has been cancelled.", { exact: true }).waitFor();
    await expect.poll(events).toHaveLength(4);
    const delivered = await events();
    const bookingReference = delivered[1][1].bookingReference;
    assert.match(bookingReference, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(delivered, [
      ["dial:date-selected", { date }], ["dial:booked", { bookingReference }],
      ["dial:rescheduled", { bookingReference }], ["dial:canceled", { bookingReference }],
    ]);
    // Load the stored cancellation again in the same frame to detect emissions from page reads.
    const reloaded = page.waitForEvent("framenavigated", target => new URL(target.url()).pathname.startsWith("/embed/manage/"));
    await frame.locator("html").evaluate(() => globalThis.location.reload());
    await reloaded;
    await frame.locator("main[aria-busy=false]").waitFor();
    await frame.getByText("This booking has been cancelled.", { exact: true }).waitFor();
    assert.deepEqual(await events(), delivered);
    assert.equal(page.url(), `${parent}/book-a-call`);
    assert.equal(redirects(), 0);
    await assertCookieFree();
  } finally { await context.close(); }
}

export async function embedBrowserJourney(eventId) {
  // The HTTPS publisher is synthetic and the Dial Worker listens on loopback.
  const browser = await chromium.launch({ headless: true, args: ["--disable-features=LocalNetworkAccessChecks"] });
  try {
    const owner = await browser.newContext();
    const snippets = await copySnippets(owner);
    await checkTextLinkIsolation(browser, parent, snippets.get("text"));
    for (const mode of modes) await lifecycle(browser, mode, snippets.get(mode.key));

    const endpoint = `${origin}/api/app/event-types/${eventId}`;
    const current = await owner.request.get(endpoint);
    assert.equal(current.status(), 200);
    const details = { ...await current.json(), availability: undefined, alternativeRequestsEnabled: undefined };
    const configured = await owner.request.patch(`${endpoint}/details`, {
      headers: { Origin: origin }, data: { ...details, postBookingRedirect: { url: `${parent}/thanks`, fields: ["utm_source", "booking_reference"] } },
    });
    assert.equal(configured.status(), 200);
    const snippet = snippets.get("floating").replace("/embed/dial.js", "/embed/dial.js?name=Visitor%20from%20the%20studio&amp;utm_source=studio");
    const { context, page, frame, events, assertCookieFree, redirects } = await openEmbed(browser, modes[0], snippet);
    try {
      const date = await book(frame, "redirect", true);
      await page.getByRole("heading", { name: "Thank you", exact: true }).waitFor();
      const destination = new URL(page.url());
      assert.equal(destination.origin, parent);
      assert.equal(destination.pathname, "/thanks");
      const bookingReference = destination.searchParams.get("booking_reference");
      assert.match(bookingReference, /^[A-Za-z0-9_-]+$/);
      assert.deepEqual([...destination.searchParams.keys()].sort(), ["booking_reference", "utm_source"]);
      assert.equal(destination.searchParams.get("utm_source"), "studio");
      assert.deepEqual(await events(), [["dial:date-selected", { date }], ["dial:booked", { bookingReference }]], "the old parent recorded the booking before the new document loaded");
      assert.equal(redirects(), 1);
      await assertCookieFree();
    } finally { await context.close(); }
  } finally { await browser.close(); }
}

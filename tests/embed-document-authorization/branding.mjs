import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { localMagicLink } from "../auth-client.mjs";

const expect = playwrightExpect.configure({ timeout: 25_000 });
const label = "Reserve my session";
const colours = {
  page: "rgb(21, 34, 51)",
  ink: "rgb(255, 255, 255)",
  button: "rgb(243, 206, 105)",
  buttonInk: "rgb(29, 28, 26)",
};
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=", "base64");

export async function workspaceBrandingJourney(origin) {
  const website = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><title>Partner website</title><main><h1>Partner website</h1><script async src="${origin}/embed/dial.js" data-dial-handle="dial-host" data-dial-embed="intro" data-dial-mode="inline"></script></main></html>`);
  });
  website.listen(0, "127.0.0.1");
  await once(website, "listening");
  const parent = `http://127.0.0.1:${website.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
    const owner = await browser.newContext();
    const invitee = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const partner = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const headers = { Origin: origin };
    const signIn = await owner.request.post(origin + "/api/auth/magic-links", { headers, data: { email: "operator@dial.test" } });
    assert.equal(signIn.status(), 202);
    const link = new URL((await localMagicLink(origin)).developmentLink);
    const session = await owner.request.post(origin + "/auth/confirm", { headers, form: { token: link.searchParams.get("token") }, maxRedirects: 0 });
    assert.equal(session.status(), 303);
    const authorized = await owner.request.put(origin + "/api/app/embed-settings", { headers, data: { allowedOrigins: [parent] } });
    assert.equal(authorized.status(), 200);

    const publicPage = await invitee.newPage();
    const embedPage = await partner.newPage();
    await Promise.all([publicPage.goto(origin + "/book/dial-host/intro"), embedPage.goto(parent)]);
    const embed = embedPage.frameLocator("iframe[title='Book intro']");
    for (const surface of [publicPage, embed]) {
      await expect(surface.getByRole("heading", { name: "Choose a day and time." })).toBeVisible();
      await expect(surface.locator(".pb-brand-logo")).toHaveCount(0);
    }
    const defaultBackground = await publicPage.locator(".pb-theme").evaluate(element => globalThis.getComputedStyle(element).backgroundColor);

    const settings = await owner.newPage();
    const pageErrors = [];
    settings.on("pageerror", error => pageErrors.push(error.message));
    await settings.goto(origin + "/app/settings");
    const panel = settings.locator("#booking-branding");
    const save = panel.getByRole("button", { name: "Save branding" });
    try { await expect(save).toBeEnabled(); }
    catch (error) { throw new Error(`Settings did not hydrate. Browser errors: ${pageErrors.join("; ") || "none"}`, { cause: error }); }
    await panel.getByLabel("Workspace logo", { exact: true }).setInputFiles({ name: "workspace.png", mimeType: "image/png", buffer: png });
    await panel.getByLabel("Booking button text", { exact: true }).fill(label);
    await save.click();
    await expect(panel.getByRole("status")).toHaveText("Booking branding saved.");
    const logoPath = await panel.getByRole("img", { name: "Current workspace logo" }).getAttribute("src");
    assert.match(logoPath, /^\/media\/brand\//);
    await Promise.all([publicPage.reload(), embedPage.reload()]);
    for (const surface of [publicPage, embed]) {
      await expect(surface.locator(".pb-brand-logo")).toHaveAttribute("src", logoPath);
      await expect(surface.locator(".pb-theme")).toHaveCSS("background-color", defaultBackground);
    }

    await panel.getByLabel("Page background", { exact: true }).fill("#152233");
    await panel.getByLabel("Page text color", { exact: true }).fill("#152233");
    await panel.getByLabel("Button color", { exact: true }).fill("#f3ce69");
    await panel.getByLabel("Button text color", { exact: true }).fill("#f3ce69");
    await save.click();
    await expect(panel.getByRole("status")).toHaveText("Booking branding saved.");
    await expect(panel.getByText(/Adjusted for contrast/)).toContainText("Page text color uses #ffffff. Button text color uses #1d1c1a.");
    await settings.reload();
    await expect(panel.getByLabel("Booking button text", { exact: true })).toHaveValue(label);
    await expect(panel.getByRole("img", { name: "Current workspace logo" })).toHaveAttribute("src", logoPath);
    const logo = await invitee.request.get(origin + logoPath);
    assert.equal(logo.status(), 200);
    assert.equal(logo.headers()["x-content-type-options"], "nosniff");
    assert.deepEqual(await logo.body(), png);

    await Promise.all([publicPage.reload(), embedPage.reload()]);
    await checkBookingSurface(publicPage, publicPage, colours, logoPath);
    await checkBookingSurface(embedPage, embed, colours, logoPath);
    await publicPage.getByRole("textbox", { name: "Name", exact: true }).fill("Branding test invitee");
    await publicPage.getByRole("textbox", { name: "Email", exact: true }).fill("branding-invitee@dial.test");
    await publicPage.getByRole("textbox", { name: /What would you like to discuss/ }).fill("Booking branding");
    await publicPage.getByRole("button", { name: label, exact: true }).click();
    await expect(publicPage).toHaveURL(/\/confirmed\?/);
    await expect(publicPage.locator(".pb-brand-logo")).toHaveAttribute("src", logoPath);
    await scanContrast(publicPage, false);
    await assertBrandWriteBoundary(owner, invitee, origin);

    await panel.getByLabel("Remove current logo").check();
    await panel.getByLabel("Booking button text", { exact: true }).fill("");
    await panel.getByLabel("Appearance").selectOption("plain");
    await save.click();
    await expect(panel.getByRole("status")).toHaveText("Booking branding saved.");
    const removed = await invitee.request.get(origin + logoPath);
    assert.equal(removed.status(), 404, "a replaced file loses public authority");
    await publicPage.goto(origin + "/book/dial-host/intro");
    await publicPage.locator(".pb-slot-button:not(:disabled)").first().click();
    await expect(publicPage.getByRole("button", { name: "Confirm booking", exact: true })).toBeEnabled();
    await expect(publicPage.locator(".pb-brand-logo")).toHaveCount(0);
  } finally {
    await browser?.close();
    await new Promise(resolve => website.close(resolve));
  }
}

async function checkBookingSurface(page, surface, expected, logoPath) {
  const logo = surface.locator(".pb-brand-logo");
  const heading = surface.getByRole("heading", { name: "Choose a day and time." });
  await expect(logo).toHaveAttribute("src", logoPath);
  await expect.poll(() => logo.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expect(surface.locator(".pb-theme")).toHaveCSS("background-color", expected.page);
  await expect(heading).toHaveCSS("color", expected.ink);
  await scanContrast(page, surface !== page);

  await surface.locator(".pb-slot-button:not(:disabled)").first().click();
  const button = surface.getByRole("button", { name: label, exact: true });
  await expect(button).toBeEnabled();
  if (surface === page) await page.reload();
  else {
    const navigated = page.waitForEvent("framenavigated", frame => frame.parentFrame() === page.mainFrame() && new URL(frame.url()).pathname.endsWith("/details"));
    await logo.evaluate(() => { globalThis.location.reload(); }).catch(error => {
      if (!String(error).includes("Execution context was destroyed")) throw error;
    });
    await navigated;
  }
  await expect(button).toBeEnabled();
  await expect(logo).toHaveAttribute("src", logoPath);
  await expect(button).toHaveCSS("background-color", expected.button);
  await expect(button).toHaveCSS("color", expected.buttonInk);
  assert.ok(contrast(expected.page, expected.ink) >= 4.5);
  assert.ok(contrast(expected.button, expected.buttonInk) >= 4.5);
  assert.ok(contrast(expected.page, expected.button) >= 3);
  await scanContrast(page, surface !== page);
}

async function scanContrast(page, framed) {
  const axe = new AxeBuilder({ page }).withRules("color-contrast");
  axe.include(framed ? ["iframe", ".pb-theme"] : ".pb-theme");
  const report = await axe.analyze();
  assert.deepEqual(report.violations.map(rule => [rule.id, rule.nodes.map(node => [node.target, node.failureSummary])]), []);
  assert.ok(report.passes.some(rule => rule.id === "color-contrast"), "axe checked rendered text");
}

function contrast(a, b) {
  const luminance = colour => colour.match(/\d+/g).map(Number).map(channel => channel / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((result, channel, index) => result + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

async function assertBrandWriteBoundary(owner, invitee, origin) {
  const path = origin + "/api/app/site-look";
  const state = await (await owner.request.get(path)).json();
  const multipart = { version: state.version, look: "site", background: "", ink: "", accent: "", buttonInk: "", bookingButtonText: "Unauthorized revision" };
  const invalid = { name: "logo.png", mimeType: "image/png", buffer: Buffer.from("not an image") };
  const headers = { Origin: origin };
  assert.equal((await invitee.request.put(path + "/brand", { headers, multipart })).status(), 401);
  assert.equal((await owner.request.put(path + "/brand", { headers: { Origin: "https://unrelated.example.test" }, multipart })).status(), 403);
  assert.equal((await owner.request.put(path + "/brand", { headers, multipart: { ...multipart, logo: invalid } })).status(), 415);
  assert.equal((await owner.request.put(path + "/brand", { headers, multipart: { ...multipart, version: "new" } })).status(), 409);
  assert.deepEqual(await (await owner.request.get(path)).json(), state, "refused saves leave all brand values and the logo intact");
}

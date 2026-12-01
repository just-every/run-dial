import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { csvRecords } from "../../src/core/features/move-in/providers/csv.ts";
import { openGate } from "../dev-key.mjs";
import { nativeSignIn } from "./native-signin.mjs";

export async function brightpathCsvJourney(origin) {
  const clinic = JSON.parse(await readFile(new URL("../../examples/brightpath-physio/clinic.json", import.meta.url), "utf8"));
  const config = await build({ entryPoints: ["src/ext/public-config.ts"], bundle: true, write: false, platform: "node", format: "esm" });
  const { publicDeploymentConfig } = await import(`data:text/javascript;base64,${Buffer.from(config.outputFiles[0].text).toString("base64")}`);
  const browser = await chromium.launch({ headless: true });
  try {
    const owner = await browser.newContext({ acceptDownloads: true });
    const invitee = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await owner.newPage();
    await openGate(owner, origin);
    await nativeSignIn(page, { origin });
    const call = async (path, { method = "GET", data, expected = 200, headers, client = owner } = {}) => {
      const response = await client.request.fetch(origin + path, { method, data, headers: { Origin: origin, ...headers } });
      assert.equal(response.status(), expected, `${method} ${path}`);
      return response.json();
    };
    await call("/api/app/profile", { method: "PATCH", data: clinic.profile });
    assert.equal((await call("/api/app/mail/check", { method: "POST", data: {} })).state, "healthy");
    const appointments = [];
    for (const details of clinic.eventTypes) {
      const event = await call("/api/app/event-types", { method: "POST", data: { ...clinic.settings, ...details }, expected: 201 });
      assert.equal(event.minimumNoticeMinutes, details.minimumNoticeMinutes);
      assert.equal((await call(`/api/app/event-types/${event.id}/publish`, { method: "POST" })).status, "published");
      const path = `/api/public/book/${clinic.profile.handle}/${details.slug}`;
      const week = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      const inviteeTimezone = clinic.profile.timezone;
      const available = await call(`${path}/availability?${new URLSearchParams({ week, inviteeTimezone })}`, { client: invitee });
      const startAt = available.slots[0]?.startAt;
      assert.ok(startAt, `${event.slug} offers a bookable slot without a calendar`);
      const selection = await call(`${path}/selection`, { method: "POST", data: { startAt, inviteeTimezone }, expected: 201, client: invitee });
      const booking = await call(`${path}/confirm`, { method: "POST", expected: 201, client: invitee, data: {
        nonce: selection.nonce, startAt, inviteeTimezone, name: "Brightpath example guest", email: "fixture@brightpath.example", answers: {},
      } });
      appointments.push({ event, bookingId: booking.bookingReference });
    }
    const [{ event: assessment, bookingId: assessmentBooking }] = appointments;
    const setup = await call("/api/app/host-setup");
    const link = setup.links.find(entry => entry.eventTypeId === assessment.id);
    assert.ok(link);
    await call(`/api/app/event-types/${assessment.id}/copy-report`, { method: "POST", data: { url: link.url }, headers: { "X-Dial-Copy-Report": "1" } });
    assert.equal((await call("/api/app/host-setup/complete", { method: "POST" })).kind, "completed");

    const bookingPage = await invitee.newPage();
    assert.equal((await bookingPage.goto(link.url)).status(), 200);
    const ownerName = publicDeploymentConfig.owner?.name;
    const brand = bookingPage.getByRole("link", { name: `${ownerName ?? "Dial"} home`, exact: true });
    await brand.waitFor();
    if (ownerName) assert.equal((await brand.innerText()).trim(), ownerName);
    assert.equal(await bookingPage.locator(".pb-theme").evaluate(node => node.style.getPropertyValue("--dial-primary").trim()), publicDeploymentConfig.theme.primary);
    assert.equal(await bookingPage.evaluate(() => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth), false);

    assert.equal((await page.goto(origin + "/app/bookings")).status(), 200);
    await page.getByRole("heading", { name: "Bookings", exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Event type", exact: true }).selectOption(assessment.id);
    await page.getByLabel("Search invitee name or email", { exact: true }).fill("fixture@brightpath.example");
    await page.waitForURL(url => url.searchParams.get("eventTypeId") === assessment.id && url.searchParams.get("query") === "fixture@brightpath.example");
    const [download] = await Promise.all([
      page.waitForEvent("download"), page.getByRole("link", { name: "Download bookings CSV", exact: true }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "bookings.csv");
    const rows = csvRecords(await readFile(await download.path(), "utf8"));
    assert.deepEqual(rows.map(row => [row.bookingId, row.eventTypeId, row.eventTitle]), [[assessmentBooking, assessment.id, assessment.title]]);
  } finally { await browser.close(); }
}

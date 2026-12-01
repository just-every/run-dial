import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { completeEmptyWorkspace } from "./first-run-fixture.mjs";

const origin = process.env.DIAL_REVIEW_ORIGIN;
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: ["--no-sandbox", "--use-mock-keychain", "--password-store=basic"],
});
try {
  const owner = await browser.newContext();
  const invitee = await browser.newContext({ locale: "en-US", timezoneId: "Australia/Brisbane", viewport: { width: 390, height: 844 } });
  async function call(path, method = "GET", data, status = 200) {
    const response = await owner.request.fetch(origin + path, { method, data, headers: { Origin: origin }, maxRedirects: 0 });
    assert.equal(response.status(), status, `${method} ${path}: ${response.status()}`);
    return response;
  }

  await call("/auth/bootstrap", "POST", { token: "dial-test-only-setup-token-at-least-32", displayName: "Morgan Bell", returnTo: "/setup" }, 303);
  await completeEmptyWorkspace(owner, origin);
  await call("/__fixtures/setup", "POST", {});
  await call("/api/app/calendar/connection", "DELETE", undefined, 204);

  const title = "Studio planning";
  const event = await (await call("/api/app/event-types", "POST", {
    slug: "studio-planning", title, description: "Bring your project notes.", durationMinutes: 30,
    color: "#176b5a", locationType: "in_person", locationLabel: "Studio", locationValue: "42 Artist Lane",
    listed: true, alternativeRequestsEnabled: false, slotIncrementMinutes: 30, minimumNoticeMinutes: 0,
    bookingHorizonDays: 90, beforeBufferMinutes: 0, afterBufferMinutes: 0, hostDayBookingLimit: null,
    questions: [], availability: Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute: 780, endMinute: 1020 })),
  }, 201)).json();

  const eventPath = `/api/app/event-types/${event.id}`;
  const ownerPage = await owner.newPage();
  await ownerPage.goto(origin + `/app/event-types/${event.id}/advanced`);
  await ownerPage.getByRole("button", { name: /^Booking language/ }).click();
  const defaultLanguage = ownerPage.getByLabel("Default booking language");
  await expect(defaultLanguage).toHaveValue("en");
  const saved = ownerPage.waitForResponse(response => response.url() === origin + eventPath + "/confirmation-language" && response.request().method() === "PUT");
  await defaultLanguage.selectOption("es");
  assert.equal((await saved).status(), 200);
  await ownerPage.reload();
  await ownerPage.getByRole("button", { name: /^Booking language/ }).click();
  await expect(defaultLanguage).toHaveValue("es");
  await call(eventPath + "/publish", "POST", {});

  const page = await invitee.newPage();
  const publicPath = `/book/dial-host/${event.slug}`;
  const week = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const picker = origin + publicPath + `?week=${week}`;
  const availabilityPath = `/api/public/book/dial-host/${event.slug}/availability`;
  let availabilityReads = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === availabilityPath) availabilityReads++; });

  const document = await page.goto(picker);
  assert.match(await document.text(), /<html lang="es"/u, "the Spanish default is present in the served document");
  await expect(page.getByRole("heading", { name: "Elige un día y una hora." })).toBeVisible();
  await expect(page.getByText(/^Studio planning · 30 minutos$/u)).toBeVisible();
  const days = page.getByRole("group", { name: "Elige un día" }).getByRole("button");
  await days.nth(1).click();
  const chosenDay = await days.nth(1).getAttribute("data-date");
  const slots = page.locator(".pb-slot-button");
  const offered = await slots.evaluateAll(buttons => buttons.map(button => button.dataset.startAt));
  assert.ok(offered.length > 1);
  await expect(slots.first().locator("span")).toHaveText(/p\.?\s*m\.?/iu);

  const reads = availabilityReads;
  await page.getByLabel("Formato de hora").selectOption("24");
  await expect(slots.first().locator("span")).toHaveText(/^13:00$/u);
  assert.deepEqual(await slots.evaluateAll(buttons => buttons.map(button => button.dataset.startAt)), offered);
  await page.getByLabel("Idioma").selectOption("en");
  await expect(page.getByRole("heading", { name: "Choose a day and time." })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByLabel("Time format").selectOption("12");
  await expect(slots.first().locator("span")).toHaveText(/PM/u);
  assert.deepEqual(await slots.evaluateAll(buttons => buttons.map(button => button.dataset.startAt)), offered);
  assert.equal(availabilityReads, reads, "presentation changes do not request new offers");
  await expect(page.locator(`[data-date="${chosenDay}"]`)).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Language").selectOption("es");
  await page.getByLabel("Formato de hora").selectOption("24");
  await slots.first().click();

  await expect(page.getByRole("heading", { name: "Confirma este horario." })).toBeVisible();
  await expect(page.getByLabel("Formato de hora")).toHaveValue("24");
  await expect(page.getByText(/13:00/u).first()).toBeVisible();
  await page.getByLabel("Nombre", { exact: true }).fill("Avery Chen");
  const spanishEmail = "spanish-visitor@example.test";
  await page.getByLabel("Correo electrónico", { exact: true }).fill(spanishEmail);
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page.getByRole("heading", { name: "Reserva confirmada." })).toBeVisible();

  // A second visitor can explicitly override the Spanish event default. The
  // first confirmation retains its own choices even after changes to the event.
  await page.goto(picker);
  await page.locator(".pb-slot-button:enabled").first().click();
  await expect(page.getByRole("heading", { name: "Confirma este horario." })).toBeVisible();
  const englishEmail = "english-visitor@example.test";
  await page.getByLabel("Nombre", { exact: true }).fill("Robin Chen");
  await page.getByLabel("Correo electrónico", { exact: true }).fill(englishEmail);
  await page.getByLabel("Idioma").selectOption("en");
  await expect(page.getByRole("heading", { name: "Confirm this time." })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Robin Chen");
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(englishEmail);
  await expect(page.getByLabel("Time format")).toHaveValue("12");
  await page.getByLabel("Time format").selectOption("24");
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByRole("heading", { name: "Booking confirmed." })).toBeVisible();

  const fixture = async () => (await call("/__fixtures/status")).json();
  const pending = await fixture();
  const spanishBooking = pending.bookings.find(row => row.invitee_email === spanishEmail);
  const englishBooking = pending.bookings.find(row => row.invitee_email === englishEmail);
  assert.deepEqual([spanishBooking.invitee_language, spanishBooking.invitee_time_format], ["es", "24"]);
  assert.deepEqual([englishBooking.invitee_language, englishBooking.invitee_time_format], ["en", "24"]);
  assert.equal(pending.booking_occurrences.find(row => row.booking_id === spanishBooking.id).start_at, offered[0]);
  await call(eventPath + "/confirmation-language", "PUT", { confirmationLanguage: "en" });
  const correspondencePath = eventPath + "/correspondence";
  const correspondence = await (await call(correspondencePath)).json();
  await call(correspondencePath, "PUT", { ...correspondence, invitationManageLinkEnabled: false });
  const { manageUrl: replacementUrl } = await (await call(`/api/app/bookings/${spanishBooking.id}/manage-link/rotate`, "POST", {})).json();

  async function delivery(booking, email) {
    const commands = pending.delivery_outbox.filter(row => row.booking_id === booking.id && row.kind === "mail_send"
      && JSON.parse(row.payload_json).to === email);
    assert.equal(commands.length, 1);
    await call("/__fixtures/deliver", "POST", { id: commands[0].id });
    const captured = (await fixture()).fixture_mail.filter(row => row.key === commands[0].idempotency_key);
    assert.equal(captured.length, 1);
    return JSON.parse(captured[0].message_json);
  }

  const spanish = await delivery(spanishBooking, spanishEmail);
  assert.equal(spanish.subject, `Reserva confirmada: ${title}`);
  assert.match(spanish.text, /Tu reserva está confirmada\./u);
  assert.match(spanish.html, /<html lang="es">/u);
  assert.match(spanish.text, /13:00/u);
  assert.doesNotMatch(spanish.text, /[ap]\.\s*m\./iu);
  const manageLink = spanish.text.match(/Gestionar esta reserva: (https?:\/\/[^\s]+)/u)?.[1];
  assert.ok(manageLink, "the delivered Spanish email has a manage link");
  assert.ok(manageLink === replacementUrl, "the Spanish text uses the active replacement link");
  const htmlManage = spanish.html.match(/<a href="([^"]+)"[^>]*>Gestionar reserva<\/a>/u)?.[1];
  assert.ok(htmlManage === replacementUrl, "the Spanish HTML uses the active replacement link");
  const calendarUrl = new URL(replacementUrl);
  calendarUrl.pathname = `/api/public${calendarUrl.pathname}/calendar.ics`;
  assert.ok(spanish.text.includes(`Añadir al calendario: ${calendarUrl.href}`), "the Spanish calendar action also uses the replacement link");
  const fresh = await browser.newContext({ locale: "en-US", timezoneId: "Australia/Brisbane" });
  const manage = await fresh.newPage();
  const manageDocument = await manage.goto(manageLink);
  assert.match(await manageDocument.text(), /<html lang="es"/u, "the email opens in Spanish before hydration, even in a fresh English browser");
  await expect(manage.getByText("Gestionar reserva", { exact: true })).toBeVisible();
  await expect(manage.getByLabel("Formato de hora")).toHaveValue("24");
  await expect(manage.getByText(/Horario actual: .*13:00/u)).toBeVisible();
  await expect(manage.getByRole("button", { name: "Reprogramar reserva" })).toBeVisible();
  const english = await delivery(englishBooking, englishEmail);
  assert.equal(english.subject, `Confirmed: ${title}`);
  assert.match(english.html, /<html lang="en">/u);
  assert.match(english.text, /13:(?:00|30)/u, "English confirmation keeps the 24-hour choice with an unrelated correspondence setting");
  assert.doesNotMatch(english.text, /\b[AP]M\b/u);
  const englishLink = english.text.match(/Manage this booking: (https?:\/\/[^\s]+)/u)?.[1];
  assert.ok(englishLink, "the delivered English email has a manage link");
  await manage.goto(englishLink);
  await expect(manage.getByText("Manage booking", { exact: true })).toBeVisible();
  await expect(manage.getByLabel("Time format")).toHaveValue("24");
} finally {
  await browser.close();
}

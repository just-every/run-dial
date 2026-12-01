import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { unzipSync } from "fflate";

async function downloadExtension(settings, state) {
  await settings.getByText("Install the Dial extension for Chrome or Edge", { exact: true }).click();
  const downloaded = settings.waitForEvent("download");
  await settings.getByRole("button", { name: "Download browser extension" }).click();
  const archive = unzipSync(await readFile(await (await downloaded).path()));
  const directory = join(state, "extension");
  await mkdir(directory);
  for (const [name, bytes] of Object.entries(archive)) {
    assert.match(name, /^[\w.-]+$/);
    await writeFile(join(directory, name), bytes);
  }
  return directory;
}

async function register(settings, callback) {
  const form = settings.getByRole("form", { name: "Create API access" });
  await form.getByLabel("Access type").selectOption("browser_extension");
  await form.getByLabel("Integration name").fill("Dial in my browser");
  await form.getByLabel("Host access").selectOption({ index: 1 });
  await form.getByLabel("Expires at").fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  await form.getByLabel("Registered HTTPS callback").fill(callback);
  const registered = settings.waitForResponse(r => r.url().endsWith("/api/app/oauth-applications") && r.request().method() === "POST");
  await form.getByRole("button", { name: "Create API access" }).click();
  const response = await registered;
  assert.equal(response.status(), 201);
  const result = await response.json();
  assert.equal("clientSecret" in result, false);
  assert.ok(result.application.hostId);
  assert.deepEqual(result.application.scopes, ["offered-times:write"]);
  return result.application.id;
}

async function paste(context, url, editor) {
  const page = await context.newPage();
  await page.route(url, route => route.fulfill({ contentType: "text/html",
    body: "<main>" + editor + "</main>" }));
  await page.goto(url);
  await page.bringToFront();
  await page.getByRole("textbox").click();
  await page.keyboard.press("ControlOrMeta+v");
  return page;
}

export async function browserExtensionJourney({ browser, origin, state, storageState }) {
  const owner = await browser.newContext({ storageState });
  const settings = await owner.newPage();
  await settings.goto(origin + "/app/settings");
  const directory = await downloadExtension(settings, state);
  const host = await chromium.launchPersistentContext(join(state, "profile"), {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory, "--password-store=basic"],
  });
  try {
    await host.addCookies(storageState.cookies);
    await offerAndBook({browser, host, owner, settings, origin});
  } finally { await host.close(); }
}

async function offerAndBook({browser, host, owner, settings, origin}) {
  const worker = host.serviceWorkers()[0] ?? await host.waitForEvent("serviceworker");
  const extension = await host.newPage();
  await extension.goto(new URL("offer.html", worker.url()).href);
  const callback = await extension.locator("#callback").inputValue();
  const client = await register(settings, callback);
  await extension.getByLabel("Dial workspace URL").fill(origin);
  await extension.getByLabel("Client ID").fill(client);
  const authorizing = host.waitForEvent("page");
  await extension.getByRole("button", { name: "Sign in to Dial" }).click();
  const consent = await authorizing;
  await consent.getByRole("button", { name: "Approve app access" }).click({ timeout: 45000 });
  await consent.getByRole("link", { name: "Return to application" }).click({ noWaitAfter: true });
  await extension.bringToFront();
  const boxes = extension.getByRole("checkbox");
  await expect(boxes.first()).toBeEnabled({ timeout: 45000 });
  const week = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const read = extension.waitForResponse(r => r.url().includes("/api/v1/availability?") && r.url().includes(week));
  await extension.getByLabel("Week starting").fill(week);
  await read;
  await expect(boxes.first()).toBeEnabled();
  const starts = [];
  for (const index of [0, 2, 4]) {
    await boxes.nth(index).check();
    starts.push(await boxes.nth(index).inputValue());
  }
  await extension.getByRole("button", { name: "Hold and copy three times" }).click();
  await expect(extension.getByRole("status")).toHaveText(/Copied three held times/);
  const publicTimes = async () => {
    const response = await owner.request.get(origin + "/api/public/book/dial-host/intro/availability?week=" + week);
    assert.equal(response.status(), 200);
    return (await response.json()).slots.map(slot => slot.startAt);
  };
  const held = await publicTimes();
  assert.ok(starts.every(start => !held.includes(start)), "all three leave ordinary availability");
  let chosenUrl;
  const compose = [
    ["https://mail.google.test/compose", '<div aria-label="Message Body" role="textbox" contenteditable="true" g_editable="true"></div>'],
    ["https://outlook.test/mail", '<div role="textbox" contenteditable="true" aria-multiline="true" aria-label="Message body"><div><br></div></div>'],
    ["https://linkedin.test/messaging", '<div class="msg-form__contenteditable" role="textbox" contenteditable="true" aria-label="Write a message"><p><br></p></div>'],
  ];
  for (const [url, editor] of compose) {
    const draft = await paste(host, url, editor);
    const anchors = draft.getByRole("link");
    await expect(anchors).toHaveCount(3);
    const copied = await anchors.evaluateAll(elements => elements.map(a => a.href));
    assert.ok(copied.every((href, i) => new URL(href).searchParams.get("offeredStart") === starts[i]));
    assert.equal(new Set(copied.map(href => new URL(href).searchParams.get("link"))).size, 1);
    chosenUrl = copied[1];
    await draft.close();
  }
  const plain = await paste(host, "https://message.test/draft", '<textarea aria-label="Message"></textarea>');
  await expect.poll(async () => (await plain.getByRole("textbox").inputValue()).includes(chosenUrl)).toBe(true);
  const guest = await browser.newContext();
  const message = await guest.newPage();
  // Follow the middle pasted link as a recipient with no operator session.
  await message.setContent('<a>Book this time</a>');
  await message.locator("a").evaluate((a, url) => { a.href = url; }, chosenUrl);
  await message.getByRole("link").click();
  await message.getByRole("button", { name: "Continue with this time" }).click();
  await message.getByLabel("Name", { exact: true }).fill("Taylor Morgan");
  assert.ok(new URL(message.url()).searchParams.get("startAt") === starts[1]);
  await message.getByLabel("Email", { exact: true }).fill("recipient@example.test");
  await message.getByLabel("What would you like to discuss?").fill("Product planning.");
  await message.getByRole("button", { name: "Confirm booking" }).click();
  await expect(message.getByRole("heading", { name: /confirmed|booked/i })).toBeVisible();
  const after = await publicTimes();
  assert.deepEqual(starts.map(start => after.includes(start)), [true, false, true]);
  await extension.getByRole("button", { name: "Create another offer" }).click();
  for (const index of [0, 2, 4]) await boxes.nth(index).check();
  await settings.reload();
  await settings.getByRole("button", { name: "Disconnect app" }).click();
  await expect(settings.getByRole("button", { name: "Disconnect app" })).toHaveCount(0);
  const refused = extension.waitForResponse(r => r.url().endsWith("/api/v1/offered-times") && r.request().method() === "POST");
  await extension.getByRole("button", { name: "Hold and copy three times" }).click();
  assert.equal((await refused).status(), 401);
  await expect(extension.getByRole("button", { name: "Sign in to Dial" })).toBeVisible();
  assert.equal((await (await owner.request.get(origin + "/api/app/booking-links")).json()).length, 1);
  await guest.close();
}

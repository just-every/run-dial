import { expect } from "@playwright/test";
import { origin } from "./runtime.mjs";

export async function checkTextLinkIsolation(browser, parent, snippet) {
  const otherOrigin = origin.replace("127.0.0.1", "localhost");
  const otherSnippet = snippet.replaceAll(origin, otherOrigin);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route(`${parent}/**`, route => route.fulfill({
      contentType: "text/html", body: `<!doctype html><body>${snippet}${otherSnippet}</body>`,
    }));
    await page.route(`${otherOrigin}/embed/dial.js`, async route => {
      await route.fulfill({ response: await context.request.get(`${origin}/embed/dial.js`) });
    });
    await page.goto(parent);
    await expect(page.locator('script[data-dial-mounted="true"]')).toHaveCount(2);
    const links = page.getByRole("link", { name: "Book a time", exact: true });
    for (const [index, installation] of [origin, otherOrigin].entries()) {
      await links.nth(index).click();
      await expect(page.getByRole("dialog")).toHaveCount(1);
      const expected = new URL("/embed/dial-host/intro", installation);
      const frameSrc = await page.locator("iframe").getAttribute("src");
      expect(frameSrc?.split("?")[0]).toBe(expected.href);
      await page.getByRole("button", { name: "Close scheduling window" }).click();
      await expect(links.nth(index)).toBeFocused();
    }
  } finally { await context.close(); }
}

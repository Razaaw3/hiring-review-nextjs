/** With many resumes, only one page is loaded, and search stays within reach. */

import type { Page } from "@playwright/test";
import { boxOf, expect, openPage, test } from "./fixtures";

test.use({ data: "long-lists", people: "many" });

const scrollToEnd = (page: Page) => page.locator(".scroll").evaluate((list) => list.scrollTo(0, list.scrollHeight));

for (const path of ["/ranking", "/resumes"]) {
  for (const [width, height] of [
    [390, 844],
    [1227, 756],
    [1440, 900],
    [1920, 1080],
  ] as const) {
    test(`search is in view at the end of ${path} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openPage(page, path);
      const search = page.getByRole("searchbox");
      const before = await boxOf(search);
      await scrollToEnd(page);
      await expect(page.locator("tbody tr").last()).toBeInViewport();
      expect(await boxOf(search)).toEqual(before);
      expect(before.y).toBeGreaterThan(0);
      const pager = await boxOf(page.locator(".pager"));
      expect(pager.y + pager.height).toBeLessThanOrEqual(height - (width < 820 ? 64 : 0));
      const top = await boxOf(page.locator(".card"));
      expect((await boxOf(page.locator("th").first())).y).toBeGreaterThanOrEqual(top.y);
    });
  }

  test(`${path} has pages, search, and returns to where it was`, async ({ page }) => {
    await openPage(page, path);
    const rows = page.locator("td.name");
    const next = page.getByRole("button", { name: "Next page" });
    await expect(rows).toHaveCount(50);
    await expect(page.locator(".pager")).toContainText("1–50 of 120");
    await expect(page.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await scrollToEnd(page);
    await next.click();
    await page.getByText("51–100 of 120").waitFor();
    await expect.poll(() => page.locator(".scroll").evaluate((list) => list.scrollTop)).toBe(0);
    await next.click();
    await page.getByText("101–120 of 120").waitFor();
    await expect(rows).toHaveCount(20);
    await expect(next).toBeDisabled();
    await rows.first().getByRole("link").click();
    await page.waitForURL("**/candidate/*");
    await page.locator(".total-figure").waitFor();
    await page.goBack();
    await page.getByText("101–120 of 120").waitFor(); // back where the reviewer was
    await page.getByRole("searchbox").pressSequentially("personc leeb", { delay: 20 });
    await page.getByText("1 result", { exact: true }).waitFor();
    await expect(rows.first()).toHaveText(/^PersonC LeeB/);
    await page.getByRole("searchbox").fill("nobody");
    await page.getByText("0 results").waitFor();
  });
}

test("the list and the summary stay level while scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, "/ranking");
  for (let i = 0; i < 2; i++) {
    expect((await boxOf(page.locator(".card"))).y).toBe((await boxOf(page.locator(".summary"))).y);
    await scrollToEnd(page);
    await page.mouse.move(600, 500);
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(200);
  }
});

test("no page loads everyone", async ({ page }) => {
  const sizes: Promise<number>[] = [];
  page.on("response", (response) => {
    if (!/\/api\/(ranking|files)/.test(response.url())) return;
    sizes.push(
      response
        .json()
        .then((body: { candidates?: unknown[]; files?: unknown[] }) => (body.candidates ?? body.files ?? []).length),
    );
  });
  for (const path of ["/", "/resumes", "/ranking", "/questions", "/candidate/1"]) {
    await openPage(page, path);
    await page.waitForLoadState("networkidle");
  }
  const found = await Promise.all(sizes);
  expect(found.length).toBeGreaterThan(0);
  expect(Math.max(...found)).toBeLessThanOrEqual(50);
});

test("a fast typist picks the right person", async ({ page }) => {
  await openPage(page, "/questions");
  await page.getByRole("button", { name: "Ask about: All resumes" }).click();
  await page.getByRole("combobox").pressSequentially("persond leec");
  await page.keyboard.press("Enter"); // before the search has been answered
  await page.getByRole("button", { name: "Ask about: PersonD LeeC" }).waitFor();
});

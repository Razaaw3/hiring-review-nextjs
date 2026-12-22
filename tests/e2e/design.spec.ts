import { readFileSync } from "node:fs";
import { boxOf, cutOff, expect, openPage, test } from "./fixtures";

test.use({ data: "design" });

for (const [width, height] of [
  [390, 700],
  [1227, 756],
  [1440, 900],
] as const) {
  test(`the chat fills a window of ${width} by ${height} and keeps the question box in view`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const started of [false, true]) {
      // before the first question, then with a conversation
      if (started) await page.unroute("**/api/questions");
      else await page.route("**/api/questions", (route) => route.fulfill({ json: [] }));
      await openPage(page, "/questions");
      const box = await boxOf(page.locator(".composer"));
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.y).toBeGreaterThan(height / 2);
      const above = await boxOf(page.locator(started ? ".messages" : ".suggestions"));
      expect(above.y + above.height).toBeLessThanOrEqual(box.y + 1);
    }
  });
}

test("candidate columns start level", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, "/candidate/1");
  const left = await boxOf(page.getByRole("heading", { name: "How the score was reached" }));
  const right = await boxOf(page.getByRole("heading", { name: "Your review" }));
  expect(left.y).toBe(right.y);
});

test("ranking column names stay in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await openPage(page, "/ranking");
  await page.locator("tr.opens").last().scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(200);
  expect((await boxOf(page.locator("th").nth(2))).y).toBeGreaterThanOrEqual(0);
});

test("sizes come from the design system", () => {
  const styles = readFileSync("src/app/globals.css", "utf8").split("[data-theme").at(-1) ?? "";
  const rules = styles.slice(styles.indexOf("}") + 1);
  const sizes = [...rules.matchAll(/(?:font-size|gap|margin(?:-\w+)?): *([^;}]+)/g)].map((match) => match[1]);
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.filter((size) => /(?<![\w.])(?!2px|1px)[1-9]\d*px/.test(size))).toEqual([]);
});

for (const width of [1170, 1227, 1440]) {
  test(`summary lines fit in the panel at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPage(page, "/ranking");
    await page.locator("tr.opens td.name a").last().focus();
    const lines = page.locator(".summary .facts > div");
    await lines.first().waitFor();
    for (const line of await lines.all()) {
      expect(await cutOff(line)).toBeLessThanOrEqual(0);
      expect((await boxOf(line)).height).toBeLessThan(30);
    }
    const buttons = await Promise.all((await page.locator(".summary a.button").all()).map(boxOf));
    expect(new Set(buttons.map((b) => b.y)).size).toBe(1);
  });
}

for (const width of [390, 1227, 1440, 1920]) {
  test(`the conversation scrolls at the edge of its card at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openPage(page, "/questions");
    const card = await boxOf(page.locator(".chat"));
    const messages = await boxOf(page.locator(".messages"));
    expect(Math.abs(messages.x + messages.width - card.x - card.width)).toBeLessThanOrEqual(1);
    const answer = await boxOf(page.locator(".answered").last());
    const box = await boxOf(page.locator(".composer"));
    expect(Math.abs(answer.x - box.x)).toBeLessThanOrEqual(8);
    expect(Math.abs(answer.x + answer.width - box.x - box.width)).toBeLessThanOrEqual(8);
  });
}

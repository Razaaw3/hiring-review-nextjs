import { PAGES, cutOff, expect, openPage, test } from "./fixtures";

test.use({ data: "layout" });

const showAllColumns = () => localStorage.setItem("reviewer", JSON.stringify({ columns: "all" }));

for (const width of [360, 414, 768, 1024, 1280, 1440, 1920]) {
  test(`nothing runs off the screen at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of PAGES) {
      await openPage(page, path);
      const found = await page.evaluate(() => {
        const outside = [...document.querySelectorAll("main *, aside *")].filter((n) => {
          if (n.closest(".scroll, .choices, svg, .unseen") || !n.getClientRects().length) return false;
          const box = n.getBoundingClientRect();
          return box.right > innerWidth + 1 || box.left < -1;
        });
        return {
          wide: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          outside: outside.map((n) => `${n.tagName}.${n.getAttribute("class")}`),
        };
      });
      expect(found, path).toEqual({ wide: 0, outside: [] });
    }
  });
}

for (const width of [360, 390, 820, 1024, 1100, 1170, 1227, 1366, 1440, 1920]) {
  test(`tables are never cut off at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/ranking", "/resumes"]) {
      await openPage(page, path);
      await page.locator(".scroll").first().waitFor();
      for (const table of await page.locator(".scroll").all()) expect(await cutOff(table), path).toBeLessThanOrEqual(0);
    }
  });
}

test("the full table can scroll on a tablet", async ({ page }) => {
  await page.addInitScript(showAllColumns);
  await page.setViewportSize({ width: 1024, height: 900 });
  await openPage(page, "/ranking");
  await expect(page.locator(".scroll").first()).toHaveCSS("overflow-x", "auto");
});

test("the full table fits on a computer screen", async ({ page }) => {
  await page.addInitScript(showAllColumns);
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await openPage(page, "/ranking");
    await expect(page.locator("th")).toHaveCount(12);
    expect(await cutOff(page.locator(".scroll"))).toBeLessThanOrEqual(0);
  }
});

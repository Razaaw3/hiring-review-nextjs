import AxeBuilder from "@axe-core/playwright";
import { PAGES, expect, openPage, test } from "./fixtures";

test.use({ data: "accessibility" });

const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

for (const theme of ["light", "dark"]) {
  test(`every page is accessible in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((theme) => {
      localStorage.setItem("reviewer", JSON.stringify({ theme, starred: [1] }));
    }, theme);
    for (const path of PAGES) {
      await openPage(page, path);
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
      const details = violations.map((v) => [v.id, v.nodes[0]?.html.slice(0, 120), v.nodes[0]?.failureSummary]);
      expect(details, path).toEqual([]);
    }
  });
}

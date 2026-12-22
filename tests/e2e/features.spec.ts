import { makePdf, resume } from "../helpers/pdfs";
import { boxOf, cutOff, expect, openPage, test } from "./fixtures";

test.use({ data: "features" });

test("personal features are remembered", async ({ page }) => {
  await openPage(page, "/");
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("heading", { name: "Sam" }).waitFor();
  await openPage(page, "/ranking");
  await page.getByRole("button", { name: "Shortlist Jane Doe" }).first().click();
  await page.locator("aside").getByRole("link", { name: "Jane Doe" }).waitFor();
  await page.getByRole("button", { name: "Dark mode" }).click();
  await openPage(page, "/ranking/shortlist");
  await expect(page.locator("td.name")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.locator("td.name a").click();
  await page.getByRole("heading", { name: "Jane Doe", level: 1 }).waitFor();
  await openPage(page, "/");
  await expect(page.locator("main")).toContainText("Back to Jane Doe");
});

test("upload and ask", async ({ page }) => {
  const content = await makePdf(resume("Ann Lee", { email: "ann@example.com" }));
  const file = { name: "Ann Lee.pdf", mimeType: "application/pdf", buffer: Buffer.from(content) };
  await openPage(page, "/resumes");
  await page.locator("input[type=file]").setInputFiles(file);
  await page.getByText("1 resume added.").waitFor();
  await page.locator("main").getByRole("link", { name: "Ann Lee", exact: true }).waitFor();
  await page.locator("input[type=file]").setInputFiles({ ...file, name: "Copy.pdf" });
  await page.getByText("0 resumes added. Already uploaded: Copy.pdf (same as Ann Lee.pdf).").waitFor();
  await openPage(page, "/questions");
  await page.getByLabel("Your question").fill("What payroll work did Ann Lee do?");
  await page.keyboard.press("Enter");
  const answer = page.locator("article").last();
  await expect(answer).toContainText("What payroll work did Ann Lee do?");
  await expect(answer).toContainText("Processed weekly payroll");
  await expect(answer).toContainText("Professional Experience");
  await expect(page.locator(".suggestions")).toBeHidden();
});

test("Shift+Enter makes a new line", async ({ page }) => {
  await openPage(page, "/questions");
  const box = page.getByLabel("Your question");
  await expect(box).toBeFocused();
  await page.keyboard.type("One");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Two");
  await expect(box).toHaveValue("One\nTwo");
});

test("choosing a candidate by typing", async ({ page }) => {
  await openPage(page, "/questions");
  await page.getByRole("button", { name: "Ask about: All resumes" }).click();
  const search = page.getByRole("combobox", { name: "Search: Ask about" });
  await search.fill("doe");
  await expect(page.getByRole("option")).toHaveText(["Jane Doe"]);
  await search.press("Enter");
  const button = page.getByRole("button", { name: "Ask about: Jane Doe" });
  await button.waitFor();
  await page.getByText("What payroll work has Jane Doe done?").waitFor();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".popup")).toBeHidden();
  await expect(button).toBeFocused();
});

test("moving through the list with the keyboard", async ({ page }) => {
  await openPage(page, "/questions");
  await page.getByRole("button", { name: "Ask about" }).click();
  const search = page.getByRole("combobox");
  const options = page.getByRole("option");
  await expect(options.first()).toHaveText("All resumes");
  await search.press("End");
  const last = await options.last().getAttribute("id");
  await expect(search).toHaveAttribute("aria-activedescendant", last ?? "");
  await search.press("Home");
  await search.press("ArrowDown");
  const second = await options.nth(1).getAttribute("id");
  await expect(search).toHaveAttribute("aria-activedescendant", second ?? "");
});

test("the open list stays on the screen", async ({ page }) => {
  for (const [width, height] of [
    [390, 700],
    [1227, 756],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openPage(page, "/questions");
    await page.getByRole("button", { name: "Ask about" }).click();
    await expect(page.getByRole("option").first()).toHaveText("All resumes");
    const box = await boxOf(page.locator(".popup"));
    expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  }
});

test("deleting asks first and says what is lost", async ({ page }) => {
  await page.route("**/api/files/*", (route) => route.fulfill({ json: { ok: true } })); // keep the shared data
  await openPage(page, "/resumes");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Delete A_scanned" }).click();
  expect(await cutOff(dialog)).toBeLessThanOrEqual(0); // a long name must wrap, not run out of the box
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  const remove = page.getByRole("button", { name: "Delete Jane Doe.pdf" });
  await remove.click();
  await expect(dialog).toContainText("All saved questions and answers");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await remove.click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await page.getByText("Jane Doe.pdf was deleted.").waitFor();
});

test("correcting a fact", async ({ page }) => {
  await openPage(page, "/candidate/2");
  await page.getByText("Correct a fact").click();
  await page.getByRole("button", { name: "Fact to correct" }).click();
  await page.getByRole("combobox", { name: "Search: Fact to correct" }).fill("start date");
  await page.keyboard.press("Enter");
  await page.getByLabel("Correct value").fill("January 2020");
  await page.getByLabel("Reason").fill("Checked with the candidate");
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Save correction" }).click();
  await page.getByText("Correction saved.").waitFor();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByText("Undone", { exact: true }).waitFor();
});

test("the ranking shows every score beside the list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, "/ranking");
  await page.locator("tr.opens").nth(1).locator("td.total").click();
  const names = page.locator("tr.opens td.name a");
  const second = await names.nth(1).innerText();
  const summary = page.getByRole("region", { name: `Summary of ${second}` });
  for (const label of [
    "Materials invoicing",
    "AR follow-through",
    "Combined AR score",
    "Payroll",
    "Vendor AP",
    "Accounting degree",
    "Advanced Excel",
  ])
    await expect(summary).toContainText(label);
  await names.first().focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.getByRole("region", { name: `Summary of ${await names.nth(2).innerText()}` }).waitFor();
});

test("the ranking can show all columns", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, "/ranking");
  await page.getByRole("button", { name: "All columns" }).click();
  await page.getByRole("columnheader", { name: "Vendor AP (not scored)" }).waitFor();
  await openPage(page, "/ranking");
  await expect(page.locator("th")).toHaveCount(12);
});

test("asking from Home and from a candidate", async ({ page }) => {
  const question = "What payroll work did Jane Doe do?";
  for (const path of ["/", "/candidate/1"]) {
    await openPage(page, path);
    await page.locator("main").getByLabel("Your question").fill(question);
    await page.keyboard.press("Enter");
    await page.getByRole("log").waitFor();
    await expect(page.locator("article").last()).toContainText(question);
    await expect(page.locator("article").last()).toContainText("Processed weekly payroll");
  }
});

test("the original CV opens from every place a candidate is reviewed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const path of ["/candidate/1", "/ranking", "/questions/1", "/resumes"]) {
    await openPage(page, path);
    const link = page.getByRole("link", { name: "View CV of" }).last();
    await expect(link).toHaveAttribute("target", "_blank");
    const reply = await page.request.get((await link.getAttribute("href")) ?? "");
    expect(reply.headers()["content-type"]).toBe("application/pdf");
  }
});

test("turning checks and gates off and back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPage(page, "/scoring");
  const save = page.getByRole("button", { name: "Save and" });
  const standard = page.getByRole("button", { name: "Use standard rules" });
  const check = (name: string) => page.getByRole("switch", { name });
  await expect(save).toBeDisabled();
  await expect(standard).toBeDisabled();
  for (const name of ["materials", "follow-through", "Payroll"]) await check(name).uncheck();
  await expect(save).toBeDisabled();
  await page.getByText("Keep at least one scored check on.").waitFor();
  for (const name of ["materials", "follow-through"]) await check(name).check();
  for (const name of ["degree", "Excel"]) await check(name).uncheck();
  await page.getByText("The highest possible total is 75.").waitFor();
  await save.click();
  await page.getByText("Saved.").waitFor();
  await expect(save).toBeDisabled();
  for (const path of ["/", "/ranking", "/candidate/2"]) {
    await openPage(page, path);
    await page.getByText("Turned off: Payroll, Accounting degree, Advanced Excel.").waitFor();
  }
  await expect(page.locator(".total-figure")).toHaveText(/of 75$/);
  await openPage(page, "/ranking");
  await page.locator("tr.opens").first().waitFor();
  await expect(page.getByRole("button", { name: "Both gates met" })).toHaveCount(0);
  await expect(page.locator("tr.group")).toHaveCount(0);
  for (const line of await page.locator(".summary .facts > div").all()) {
    expect(await cutOff(line)).toBeLessThanOrEqual(0);
  }
  await page.getByRole("button", { name: "All columns" }).click();
  await page.getByRole("columnheader", { name: "Total (75)" }).waitFor();
  expect(await cutOff(page.locator(".scroll"))).toBeLessThanOrEqual(0);
  await openPage(page, "/scoring");
  await standard.click();
  await page.getByText("Standard rules. The highest possible total is 100.").waitFor();
  await openPage(page, "/ranking");
  await page.locator("tr.opens").first().waitFor();
  await expect(page.getByText("Turned off")).toHaveCount(0);
});

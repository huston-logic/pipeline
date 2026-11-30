import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// One-tap actions happen in place (run 12, decision 0062): with scripts on, Done, Start timer, Stop and Undo never
// reload the page; with scripts off each is a plain form post that lands on the same page. Each test puts back what
// it changed (Undo after Done, a discarded timer).
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

const notice = (page: Page) => page.locator(".corner-notice");
const chip = (page: Page) => page.locator(".corner-chip");
const press = (page: Page, name: RegExp) => page.getByRole("button", { name }).first();
// Start timer lives in a task row's actions, which open with the row.
const openFirstTask = (page: Page) => page.locator(".today-group > ul > li.task-row:not(.next-step-row):not(.project-row) > details.task-open > summary").first().click();
const mark =(page: Page) => page.evaluate(() => (window as unknown as { __marker?: number }).__marker);

async function expectClean(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
}

// A timer an earlier, interrupted run left on a reused local database would hide every Start timer button.
async function discardStrayTimer(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  if ((await chip(page).count()) === 0) return;
  await chip(page).getByRole("button", { name: /^Undo/ }).click();
  const confirm = page.getByRole("button", { name: "Discard timer" });
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await page.goto("/", { waitUntil: "networkidle" });
}

test.describe.serial("with scripts on", () => {
  test("Done, Start timer, Stop and Undo change the page in place", async ({ page }) => {
    await discardStrayTimer(page);
    await page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
    const inPlace = async () => {
      expect(await mark(page), "the page was not reloaded").toBe(1);
      expect(await page.evaluate(() => performance.getEntriesByType("navigation").length)).toBe(1);
    };

    await press(page, /^Done/).click();
    await expect(notice(page)).toContainText("Done");
    await inPlace();
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(notice(page)).toContainText("Undone");
    await inPlace();

    await openFirstTask(page);
    await press(page, /^Start timer/).click();
    await expect(chip(page)).toBeVisible();
    await inPlace();
    await expectClean(page, "timer running");

    await chip(page).getByRole("button", { name: /^Stop/ }).click();
    await expect(notice(page)).toContainText("Time logged");
    await inPlace();
    await expectClean(page, "time logged");

    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(chip(page)).toBeVisible();
    await chip(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(chip(page)).toHaveCount(0);
    await inPlace();
  });

  // A row's forms arrive as <noscript> markup and are unfolded when the row opens; the unfolded Edit still saves in place.
  test("an opened row's Edit form saves in place", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
    const row = page.locator(".today-group > ul > li.task-row:not(.next-step-row):not(.project-row)").first();
    await row.locator(":scope > details.task-open > summary").click();
    await row.locator("details.task-edit > summary").click();
    await row.locator("details.task-edit textarea").fill("Bring last quarter's receipts.");
    await row.locator("details.task-edit").getByRole("button", { name: /^Save/ }).click();
    await expect(notice(page)).toContainText("Saved");
    expect(await mark(page), "the page was not reloaded").toBe(1);
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(notice(page)).toContainText("Undone");
    expect(await mark(page), "the page was not reloaded").toBe(1);
  });

  // Run 13 (decision 0063): every notice has Close. With scripts on it empties the live region in place and takes
  // `change` out of the address, so a reload does not bring the notice back. Writes nothing.
  test("Close empties a notice in place and drops change from the address", async ({ page }) => {
    await page.goto("/pipeline?view=list&change=chg_seed00000012", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
    await expect(notice(page)).toContainText("Added");
    await expectClean(page, "a notice with Close");
    await notice(page).getByRole("button", { name: "Close" }).click();
    await expect(notice(page)).toBeEmpty();
    expect(await mark(page), "the page was not reloaded").toBe(1);
    expect(new URL(page.url()).search).toBe("?view=list");
  });

  // Run 13: a filter select on a list page applies at once, as Today's do. Writes nothing.
  test("a Leads filter applies in place and says how many it shows", async ({ page }) => {
    await page.goto("/leads", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
    await page.locator("#leads-status").selectOption("closed");
    await expect(page).toHaveURL(/status=closed/);
    await expect(notice(page)).toContainText("Showing 2 leads.");
    expect(await mark(page), "the page was not reloaded").toBe(1);
    await expect(page.locator("#leads-status")).toBeFocused();
  });
});

test.describe.serial("with scripts off", () => {
  test.use({ javaScriptEnabled: false });

  test("Close is a plain link back to the same page without the notice", async ({ page }) => {
    await page.goto("/pipeline?view=list&change=chg_seed00000012");
    await notice(page).getByRole("button", { name: "Close" }).click();
    await expect(page).toHaveURL(/\/pipeline\?view=list$/);
    await expect(notice(page)).toBeEmpty();
  });

  test("each action is a plain form post that lands back on the same page", async ({ page }) => {
    await discardStrayTimer(page);
    await press(page, /^Done/).click();
    await expect(page).toHaveURL(/\/\?change=chg_/);
    await expect(notice(page)).toContainText("Done");
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(notice(page)).toContainText("Undone");

    await openFirstTask(page);
    await press(page, /^Start timer/).click();
    await expect(chip(page)).toContainText("since");
    await chip(page).getByRole("button", { name: /^Stop/ }).click();
    await expect(notice(page)).toContainText("Time logged");
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(chip(page)).toBeVisible();
    await chip(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(chip(page)).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/");
  });
});

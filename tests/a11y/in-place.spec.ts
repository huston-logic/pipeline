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

  // Run 15: a task's status is set from its open row, in place; the reason shows only while Blocked is chosen.
  test("an opened row's Status form sets Blocked with a reason in place, and Undo puts it back", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
    const row = page.locator(".today-group > ul > li.task-row:not(.next-step-row):not(.project-row)").first();
    await row.locator(":scope > details.task-open > summary").click();
    const form = row.locator("form.task-status-form");
    await expect(form.getByLabel("Status")).toBeVisible();
    await expect(form.getByLabel("Blocked reason")).toBeHidden();
    await form.getByLabel("Status").selectOption("blocked");
    await expect(form.getByLabel("Blocked reason")).toBeVisible();
    await expectClean(page, "an open row with the Status form");
    await form.getByLabel("Blocked reason").fill("Waiting on the permit");
    await form.getByRole("button", { name: /^Set status/ }).click();
    await expect(notice(page)).toContainText("Blocked");
    const first = page.locator(".today-group > ul > li.task-row:not(.next-step-row):not(.project-row)").first();
    await expect(first.locator(".task-status-tag").first()).toHaveText("Blocked");
    await expect(first.locator(".task-reason").first()).toHaveText("Waiting on the permit");
    expect(await mark(page), "the page was not reloaded").toBe(1);
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(notice(page)).toContainText("Undone");
    await expect(first.locator(".task-status-tag")).toHaveCount(0);
    await expect(first.locator(".task-reason")).toHaveCount(0);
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

// Run 14 (decision 0065): lead, deal and project actions happen on the page. Panels open a page's form in place; a question
// or a refusal takes the form's place. Each test puts back what it changed.
test.describe.serial("lead, deal and project actions in place", () => {
  const setMark = (page: Page) =>
    page.evaluate(() => {
      (window as unknown as { __marker?: number }).__marker = 1;
    });
  const panel = (page: Page) => page.locator("section.inline-panel");

  /** The corner's Undo, in place; one that removes records asks first, at the top of the page, and is confirmed there. */
  async function undoHere(page: Page) {
    await notice(page).getByRole("button", { name: /^Undo/ }).click();
    const sure = panel(page).getByRole("button", { name: "Undo the change" });
    const done = notice(page).getByText(/^(Undone|Undid)/);
    await expect(sure.or(done).first()).toBeVisible();
    if (await sure.isVisible()) {
      await expectClean(page, "the undo question in place");
      await sure.click();
    }
    await expect(done).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
  }

  /** Undoes the newest change on the Changes page, confirming when it removes records. */
  async function undoNewest(page: Page) {
    await page.goto("/changes", { waitUntil: "networkidle" });
    await page.locator("main").getByRole("button", { name: /^Undo change/ }).first().click();
    const confirm = page.getByRole("button", { name: "Undo the change" });
    const done = notice(page).getByText(/^(Undone|Undid)/);
    await expect(confirm.or(done).first()).toBeVisible();
    if (await confirm.isVisible()) await confirm.click();
    await expect(done).toBeVisible();
  }

  test("a new lead to a started project takes two page loads", async ({ page }) => {
    const who = `Riley Panel ${Date.now()}`;
    await page.goto("/leads", { waitUntil: "networkidle" });
    let loads = 0;
    page.on("load", () => loads++);
    const main = page.locator("main");

    await main.getByRole("link", { name: "Add a lead" }).click();
    await expect(panel(page).getByRole("heading", { level: 2, name: "Add a lead" })).toBeFocused();
    await expectClean(page, "Add a lead as a panel");
    const lead = page.locator('form[action="/leads/new"]');
    await lead.getByLabel("Name", { exact: true }).fill(who);
    await lead.getByLabel("Phone").fill("555-0123");
    await lead.getByRole("button", { name: "Add the lead" }).click();
    await page.waitForURL(/\/contacts\/ct_/);
    expect(loads, "the new lead's own page").toBe(1);

    await main.getByRole("button", { name: "Log the call" }).click();
    await expect(page.locator('[data-region="timeline"]')).toContainText("Called.");
    await expect(page.locator(".lead-status-line")).toContainText("Contacted");

    await main.getByRole("link", { name: "Qualify" }).click();
    await expectClean(page, "Qualify as a panel");
    await panel(page).getByLabel("Deal title").fill("Panel flow deal");
    await panel(page).getByRole("button", { name: "Qualify" }).click();
    await page.waitForURL(/\/deals\/dl_/);
    expect(loads, "the new deal's own page").toBe(2);

    await main.locator("form.move select").selectOption({ label: "Call booked" });
    await main.getByRole("button", { name: /^Move/ }).click();
    await expect(main.locator(".deal-status")).toContainText("Call booked");

    await main.locator("form.move select").selectOption({ label: "Won" });
    await main.getByRole("button", { name: /^Move/ }).click();
    await expect(panel(page).getByRole("heading", { level: 2 })).toContainText("as Won?");
    await expect(main.locator("form.move")).toHaveCount(0);
    await expectClean(page, "the Won question in place");
    await panel(page).getByRole("button", { name: "Mark as Won" }).click();
    await expect(main.locator(".deal-status")).toContainText("Won");

    await expect(panel(page).getByRole("heading", { level: 2 })).toContainText("New project from Panel flow deal");
    await expectClean(page, "Start a project as a panel");
    // Show tasks (a GET form) fills the panel again, on the page.
    await panel(page).getByLabel("Kitchen remodel").check();
    await panel(page).getByRole("button", { name: "Show tasks" }).click();
    await expect(panel(page).locator('input[name="template"][type="hidden"]')).toHaveCount(1);
    await panel(page).getByRole("button", { name: "Add the project" }).click();
    await expect(page.locator('[data-region="projects"]').getByRole("link", { name: "Panel flow deal" })).toBeVisible();
    await expect(page.locator("#start-another-project")).toBeFocused();
    await expect(page.locator('[data-region="start-project"]')).toBeEmpty();
    await expect(notice(page)).toContainText("Added project");
    expect(loads, "a new lead to a started project").toBe(2);

    // Its Undo is in place too.
    await setMark(page);
    await undoHere(page);
    await expect(page.locator('[data-region="projects"]')).toBeEmpty();
    expect(await mark(page)).toBe(1);
    // Then the rest is taken back, newest first (decision 0066): Won, the move, Qualify, the call and the lead.
    const deal = page.url();
    await undoNewest(page);
    await page.goto(deal, { waitUntil: "networkidle" });
    await expect(main.locator(".deal-status")).toContainText("Call booked");
    for (let left = 4; left > 0; left--) await undoNewest(page);
    expect((await page.goto(deal))?.status(), "the deal is gone").toBe(404);
    await page.goto("/leads");
    await expect(main).not.toContainText(who);
  });

  test("a move and its Undo change every part of the deal page, with no load", async ({ page }) => {
    await page.goto("/deals/dl_seed01", { waitUntil: "networkidle" });
    await setMark(page);
    const before = (await page.locator(".deal-status").innerText()).trim();
    await page.locator("form.move select").selectOption({ label: "Proposal sent" });
    await page.locator("main").getByRole("button", { name: /^Move/ }).click();
    await expect(page.locator(".deal-status")).toContainText("Proposal sent");
    await expect(page.locator('[data-region="deal"]')).toContainText("Proposal sent");
    await expect(page.locator('[data-region="timeline"]')).toContainText("to Proposal sent.");
    await undoHere(page);
    await expect(page.locator(".deal-status")).not.toContainText("Proposal sent");
    await expect(page.locator('[data-region="timeline"]')).not.toContainText("to Proposal sent.");
    expect((await page.locator(".deal-status").innerText()).trim()).toBe(before);
    expect(await mark(page), "the page was not reloaded").toBe(1);
  });

  test("Archive deal and its Undo happen in place", async ({ page }) => {
    await page.goto("/deals/dl_seed01", { waitUntil: "networkidle" });
    await setMark(page);
    await page.getByRole("button", { name: /^Archive deal/ }).click();
    await expect(page.locator('[data-region="deal"]')).toContainText("This deal is archived.");
    await expect(page.locator("form.move")).toHaveCount(0);
    await undoHere(page);
    await expect(page.getByRole("button", { name: /^Archive deal/ })).toBeVisible();
    expect(await mark(page)).toBe(1);
  });

  test("an archived deal is found on Archived deals and brought back in place", async ({ page }) => {
    await page.goto("/deals/dl_seed01", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^Archive deal/ }).click();
    await expect(page.locator('[data-region="deal"]')).toContainText("This deal is archived.");
    await page.goto("/pipeline/archived", { waitUntil: "networkidle" });
    // Found by its address: the demo seed's titles may change (decision 0016).
    await expect(page.locator('main a[href="/deals/dl_seed01"]')).toBeVisible();
    await expectClean(page, "Archived deals with a row");
    await setMark(page);
    await page.getByRole("button", { name: /^Bring back deal/ }).click();
    await expect(page.getByText("No archived deals.")).toBeVisible();
    expect(await mark(page), "the page was not reloaded").toBe(1);
    await page.goto("/pipeline", { waitUntil: "networkidle" });
    await expect(page.locator('[data-deal="dl_seed01"]')).toBeVisible();
  });

  test("a refused move is answered where the form was, and Back to the page puts the form back", async ({ page }) => {
    await page.goto("/deals/dl_seed01", { waitUntil: "networkidle" });
    await setMark(page);
    await page.locator("main").getByRole("button", { name: /^Move/ }).click();
    await expect(panel(page)).toContainText("The deal wasn't moved");
    await expectClean(page, "a refused move in place");
    await panel(page).getByRole("link", { name: "Back to the page" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator("form.move")).toHaveCount(1);
    expect(await mark(page)).toBe(1);
  });

  test("Cancel and Escape close a panel and give the focus back; Escape keeps what was typed", async ({ page }) => {
    await page.goto("/contacts/ct_lead03", { waitUntil: "networkidle" });
    await setMark(page);
    const qualify = page.getByRole("link", { name: "Qualify" });
    await qualify.click();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(qualify).toBeFocused();
    await qualify.click();
    await panel(page).getByLabel("Deal title").fill("Half typed");
    await page.keyboard.press("Escape");
    await expect(panel(page).getByLabel("Deal title")).toHaveValue("Half typed");
    // Another panel never replaces it.
    await page.getByRole("link", { name: "Edit details" }).click();
    await expect(panel(page)).toHaveCount(1);
    await expect(panel(page).getByLabel("Deal title")).toHaveValue("Half typed");
    await panel(page).getByRole("link", { name: "Cancel" }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(qualify).toBeFocused();
    expect(await mark(page)).toBe(1);
  });

  test("a half-typed note and a half-filled panel survive another action on the page", async ({ page }) => {
    await page.goto("/contacts/ct_lead03", { waitUntil: "networkidle" });
    await setMark(page);
    const status = (await page.locator(".lead-status-line").innerText()).trim();
    await page.locator("summary", { hasText: "Log a call, email or note" }).click();
    await page.getByLabel("What happened").fill("Half a note");
    await page.getByRole("link", { name: "Qualify" }).click();
    await panel(page).getByLabel("Deal title").fill("Half a deal");
    await page.getByRole("button", { name: "Log the call" }).click();
    await expect(notice(page)).toContainText("Logged a call");
    await expect(page.getByLabel("What happened")).toHaveValue("Half a note");
    await expect(panel(page).getByLabel("Deal title")).toHaveValue("Half a deal");
    expect(await mark(page)).toBe(1);
    await undoNewest(page);
    await page.goto("/contacts/ct_lead03", { waitUntil: "networkidle" });
    expect((await page.locator(".lead-status-line").innerText()).trim()).toBe(status);
  });

  test("editing a person and a project's status save in place", async ({ page }) => {
    await page.goto("/contacts/ct_lead03", { waitUntil: "networkidle" });
    await setMark(page);
    await page.getByRole("link", { name: "Edit details" }).click();
    await panel(page).getByLabel("Source").fill("trade show");
    await panel(page).getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator('[data-region="details"]')).toContainText("trade show");
    await expect(panel(page)).toHaveCount(0);
    expect(await mark(page)).toBe(1);
    await undoHere(page);
    await expect(page.locator('[data-region="details"]')).not.toContainText("trade show");

    // A new name shows in the heading and the tab's title.
    const name = (await page.locator("h1").innerText()).trim();
    await page.getByRole("link", { name: "Edit details" }).click();
    await panel(page).getByLabel(/^Name/).fill("Imani Renamed");
    await panel(page).getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator("h1")).toHaveText("Imani Renamed");
    await expect(page).toHaveTitle(/^Imani Renamed /);
    await undoHere(page);
    await expect(page.locator("h1")).toHaveText(name);
    expect(await mark(page)).toBe(1);

    await page.goto("/projects/pj_seed01", { waitUntil: "networkidle" });
    await setMark(page);
    const tag = page.locator(".project-head .tag");
    const was = (await tag.innerText()).trim();
    const select = page.locator("form.project-status select");
    const other = await select.locator("option:not([selected])").first().innerText();
    await select.selectOption({ label: other });
    await page.getByRole("button", { name: "Save status" }).click();
    await expect(tag).toHaveText(other);
    await undoHere(page);
    await expect(tag).toHaveText(was);
    expect(await mark(page)).toBe(1);
  });
});

test.describe.serial("with scripts off", () => {
  test.use({ javaScriptEnabled: false });

  test("a panel's link is an ordinary link, and Won asks on its own page", async ({ page }) => {
    await page.goto("/leads");
    await page.locator("main").getByRole("link", { name: "Add a lead" }).click();
    await expect(page).toHaveURL(/\/leads\/new/);
    await page.goto("/deals/dl_seed01");
    await page.locator("form.move select").selectOption({ label: "Won" });
    await page.locator("main").getByRole("button", { name: /^Move/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("as Won?");
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/deals\/dl_seed01$/);
  });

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

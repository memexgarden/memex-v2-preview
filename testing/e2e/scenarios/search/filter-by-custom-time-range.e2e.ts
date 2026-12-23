import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// A real public page, saved during the test (saved-at = now).
const TARDIGRADE = "https://en.wikipedia.org/wiki/Tardigrade";

/** A local calendar day relative to today, as a date field takes it. */
function day(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

describe("filter by a custom time range", () => {
  test("a range that ends yesterday hides a page saved today; clearing it shows the page again", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const {
      account,
      pages: [page],
    } = await accounts.copy("library", { urls: [TARDIGRADE] });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await expect(library.card(page!.title!)).toBeVisible();
    await sidebar.expandFilter("Time Range");

    await sidebar.untilField.fill(day(-1));

    await expect(library.card(page!.title!)).toBeHidden();

    await sidebar.untilField.fill("");

    await expect(library.card(page!.title!)).toBeVisible();
  });

  test("the calendar shows the whole week the first time it opens, and Today sets the field", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const {
      account,
      pages: [page],
    } = await accounts.copy("library", { urls: [TARDIGRADE] });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await expect(library.card(page!.title!)).toBeVisible();
    await sidebar.expandFilter("Time Range");

    await sidebar.openFromCalendarButton.click();

    await expect(sidebar.calendarGrid).toBeVisible();
    await evidence.capture("first-open-calendar");
    await expect.poll(() => sidebar.calendarFitsItsPopup()).toBe(true);

    await screen.getByRole("button", { name: "Today", exact: true }).click();

    await expect(sidebar.calendarGrid).toBeHidden();
    await expect(sidebar.fromField).toHaveValue(day(0));
  });

  test("a range from today keeps the page; a range from tomorrow hides it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const {
      account,
      pages: [page],
    } = await accounts.copy("library", { urls: [TARDIGRADE] });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await expect(library.card(page!.title!)).toBeVisible();
    await sidebar.expandFilter("Time Range");

    await sidebar.fromField.fill(day(0));

    await expect(library.card(page!.title!)).toBeVisible();

    await sidebar.fromField.fill(day(1));

    await expect(library.card(page!.title!)).toBeHidden();
  });

  test("refuses a start after the end, and keeps showing the page", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const {
      account,
      pages: [page],
    } = await accounts.copy("library", { urls: [TARDIGRADE] });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await expect(library.card(page!.title!)).toBeVisible();
    await sidebar.expandFilter("Time Range");
    await sidebar.untilField.fill(day(1));

    await sidebar.fromField.fill(day(2));

    await expect(sidebar.text("From must be before Until.")).toBeVisible();
    await expect(library.card(page!.title!)).toBeVisible();
  });
});

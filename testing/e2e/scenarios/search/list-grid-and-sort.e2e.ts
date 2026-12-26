import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// Real public pages, saved in this order; titles come from the live save.
const PAGES = [
  "https://en.wikipedia.org/wiki/Photosynthesis",
  "https://en.wikipedia.org/wiki/Tardigrade",
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/418",
];

function inOrder(titles: string[]): RegExp[] {
  return titles.map(
    (title) => new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
}

describe("layout and sort of results", () => {
  test("sorts oldest first and back to newest first", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const { account, pages: saved } = await accounts.seeded("library");
    const oldestFirst = saved.map((page) => page.title!);
    const newestFirst = oldestFirst.toReversed();
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await expect(library.cards).toHaveText(inOrder(newestFirst));

    await library.sortBy("Oldest");

    await expect(library.sortButton).toHaveAccessibleName("Sort by Oldest");
    await expect(library.cards).toHaveText(inOrder(oldestFirst));
    // The sort is not part of the restored dashboard state (open question
    // for Oliver), so no reload check here.

    await library.sortButton.click();
    await expect(library.sortChoice("Oldest")).toBeChecked();
    await expect(library.sortChoice("Newest")).not.toBeChecked();
    await library.sortChoice("Newest").click();

    await expect(library.sortButton).toHaveAccessibleName("Sort by Newest");
    await expect(library.cards).toHaveText(inOrder(newestFirst));
  });

  test("switches between grid and list with the same results, and keeps the layout after a reload", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const { account, pages: saved } = await accounts.seeded("library");
    const newestFirst = saved.map((page) => page.title!).toReversed();
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await expect(library.cards).toHaveText(inOrder(newestFirst));
    // The button names the layout it switches to.
    await expect(library.layoutButton("Grid")).toBeVisible();

    await library.layoutButton("Grid").click();

    await expect(library.layoutButton("List")).toBeVisible();
    await expect(library.cards).toHaveText(inOrder(newestFirst));
    await browser.reload();
    await expect(library.layoutButton("List")).toBeVisible();
    await expect(library.cards).toHaveText(inOrder(newestFirst));

    await library.layoutButton("List").click();

    await expect(library.layoutButton("Grid")).toBeVisible();
    await expect(library.cards).toHaveText(inOrder(newestFirst));
  });
});

import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

const SEARCH_FUNCTION = "**/api/v1/functions/stream-search";

describe("a search whose connection ends early", () => {
  test("shows an error, not an empty result, and the library opens again", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    const [wikipedia, mdn] = await saveCapturedPagesFromTwoDomains(account);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await expect(library.card(wikipedia.title)).toBeVisible();
    // The connection ends before the first event of the search arrives.
    await browser.route(SEARCH_FUNCTION, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: "",
      }),
    );

    await library.chooseSearchMode("Use AI search");
    await library.search("echidna");

    await expect(library.searchError).toBeVisible();
    await expect(library.endOfResults).toBeHidden();
    await evidence.capture("cut-search", library.searchError);

    await browser.unroute(SEARCH_FUNCTION);
    await library.clearSearch();

    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeVisible();
    await expect(library.searchError).toBeHidden();
  });
});

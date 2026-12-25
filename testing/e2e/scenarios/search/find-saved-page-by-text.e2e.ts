import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, switchAccount, test } from "../../fixtures.ts";
import {
  saveCapturedPagesFromTwoDomains,
  waitUntilSearchable,
} from "../../fixtures-captured-pages.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// Words of testing/e2e/captures/web-pages-two-domains.json. "puggles" is only
// in the text of the Wikipedia page, not in its title. "fractional" is only in
// the text of the MDN page.
const WIKIPEDIA_BODY_WORD = "puggles";
const MDN_BODY_WORD = "fractional";
// A word of neither page.
const ABSENT_WORD = "xylophonist";

// Text search needs no embeddings, so this runs without an AI provider.
// search/keyword-search.e2e.ts has the other input rules, on full live pages.
describe("find a saved page by its text", () => {
  test("finds each page by a word of its body, says when nothing matches, and lists the library again", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const [wikipedia, mdn] = await saveCapturedPagesFromTwoDomains(account);
    await waitUntilSearchable([wikipedia, mdn]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeVisible();

    await library.search(WIKIPEDIA_BODY_WORD);
    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeHidden();

    await library.search(MDN_BODY_WORD);
    await expect(library.card(mdn.title)).toBeVisible();
    await expect(library.card(wikipedia.title)).toBeHidden();

    await library.search(ABSENT_WORD);
    await expect(library.noResultsMessage).toBeVisible();
    await expect(library.cards).toHaveCount(0);

    await library.clearSearch();
    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeVisible();
  });

  test("finds a new page with the same words that found nothing before the page was indexed", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    const [wikipedia, mdn] = await saveCapturedPagesFromTwoDomains(account);
    await library.search(WIKIPEDIA_BODY_WORD);
    await expect(library.noResultsMessage).toBeVisible();

    await waitUntilSearchable([wikipedia, mdn]);
    await library.search(WIKIPEDIA_BODY_WORD);

    await expect(library.card(wikipedia.title)).toBeVisible();
  });

  test("does not find a page that only another account saved", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await accounts.create();
    const other = await accounts.create();
    const [wikipedia] = await saveCapturedPagesFromTwoDomains(owner);
    await waitUntilSearchable([wikipedia]);
    await signIn(app, browser, owner);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await library.search(WIKIPEDIA_BODY_WORD);
    await expect(library.card(wikipedia.title)).toBeVisible();

    await switchAccount(app, browser, other);
    await library.goto();
    await expect(library.emptyLibraryHeading).toBeVisible();
    await library.search(WIKIPEDIA_BODY_WORD);

    await expect(library.noResultsMessage).toBeVisible();
    await expect(library.card(wikipedia.title)).toBeHidden();
  });
});

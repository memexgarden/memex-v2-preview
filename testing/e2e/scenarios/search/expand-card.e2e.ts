import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { savePages, signIn, test } from "../../fixtures.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// A real public page, whose description is longer than a collapsed card.
const PAGE =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/418";

describe("expand a card", () => {
  test("collapses with its button, and a click on the expanded card opens the page", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    const [page] = await savePages(account, [PAGE]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    const card = library.card(page!.title!);
    const collapse = library.collapseCardButton(page!.title!);
    await expect(card).toBeVisible();
    await expect(collapse).toBeHidden();

    await library.expandCard(page!.title!);
    await expect(collapse).toBeVisible();
    await evidence.capture("card-expanded", card);

    await collapse.click();
    await expect(collapse).toBeHidden();
    await expect(browser).toHaveURL(/\/dashboard/);

    await library.expandCard(page!.title!);
    await expect(collapse).toBeVisible();
    const tab = await browser.waitForPopup(() =>
      library.openCard(page!.title!),
    );
    expect(new URL(await tab.url()).pathname).toBe(`/read/${page!.id}`);
    await tab.close();
  });
});

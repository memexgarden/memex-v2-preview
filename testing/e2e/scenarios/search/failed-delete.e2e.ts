import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// Every delete of a saved page goes through this backend function.
const DELETE_FUNCTION = "**/api/v1/functions/delete-content-entity";

describe("a delete that fails", () => {
  test("puts the card back with a message, and a second delete works", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const account = await accounts.create();
    const [wikipedia, mdn] = await saveCapturedPagesFromTwoDomains(account);
    const libraryRows = () =>
      backend.rows(account, "user_content_entities", {
        content_id: `eq.${wikipedia.id}`,
      });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    await library.goto();
    await expect(library.card(wikipedia.title)).toBeVisible();
    // The connection to the delete function drops.
    await browser.route(DELETE_FUNCTION, (route) => route.abort());

    await library.chooseCardAction(wikipedia.title, "Delete");
    await library.confirmDelete();

    await expect(
      library.notification("Could not delete the item."),
    ).toBeVisible();
    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeVisible();
    expect(await libraryRows()).toHaveLength(1);
    await evidence.capture("failed-delete", undefined, { layout: true });

    await browser.unroute(DELETE_FUNCTION);
    await library.chooseCardAction(wikipedia.title, "Delete");
    await library.confirmDelete();

    await expect(library.card(wikipedia.title)).toBeHidden();
    await expect(library.card(mdn.title)).toBeVisible();
    await expect.poll(async () => (await libraryRows()).length).toBe(0);
  });
});

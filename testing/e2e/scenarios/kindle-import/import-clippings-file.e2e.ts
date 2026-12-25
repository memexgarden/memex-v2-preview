import { readFileSync } from "node:fs";
import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { realFile, signIn, test } from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
import { KindleClippingsImportPageObject } from "../../page-objects/kindle-clippings-import-page-object.ts";

// A real Kindle export with provenance in testing/e2e/files/README.md.
const CLIPPINGS_FILE = "walden-tom-sawyer-my-clippings.txt";
const WALDEN = {
  title: "Walden",
  highlights: [
    "Books must be read as deliberately and reservedly as they were written.",
    "the adventurous student will always study classics, in whatever language they may be written and however ancient they may be.",
  ],
};
const TOM_SAWYER = {
  title: "The Adventures of Tom Sawyer",
  highlights: [
    "that in order to make a man or a boy covet a thing, it is only necessary to make the thing difficult to attain.",
    "Often, the less there is to justify a traditional custom, the harder it is to get rid of it.",
  ],
};
// The recorded ISBN lookup of these two books, so that no test asks Open Library.
const BOOK_LOOKUP = JSON.parse(
  readFileSync(
    new URL(
      "../../captures/kindle-clippings-open-library.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { response: { body: unknown } };

describe("import a Kindle clippings file", () => {
  test(
    "shows the books of the file and the highlights of the chosen book",
    { timeout: 180_000 },
    async ({ app, browser, screen, accounts, evidence }) => {
      const account = await accounts.create();
      await browser.route(/enrich-kindle-clippings-books/, (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(BOOK_LOOKUP.response.body),
        }),
      );
      await signIn(app, browser, account);
      const addContent = new AddContentPageObject(app, screen);
      const clippingsImport = new KindleClippingsImportPageObject(screen);
      await addContent.goto();

      await addContent.uploadFiles([realFile(CLIPPINGS_FILE)]);

      await expect(clippingsImport.title).toBeVisible();
      for (const { title } of [WALDEN, TOM_SAWYER]) {
        await expect(clippingsImport.book(title)).toBeVisible();
      }
      for (const highlight of WALDEN.highlights) {
        await expect(clippingsImport.clipping(highlight)).toBeVisible();
      }
      await evidence.capture("kindle-clippings-preview");

      await clippingsImport.book(TOM_SAWYER.title).click();
      for (const highlight of TOM_SAWYER.highlights) {
        await expect(clippingsImport.clipping(highlight)).toBeVisible();
      }
    },
  );
});

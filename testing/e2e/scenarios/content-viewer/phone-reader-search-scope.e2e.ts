import { expect } from "e2e";
import { savePage, signIn, test } from "../../fixtures.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

test("the search box over a page says whether it searches this page or the library", async ({
  app,
  browser,
  screen,
  accounts,
}) => {
  const account = await accounts.create();
  const saved = await savePage(
    account,
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204",
  );
  await signIn(app, browser, account);
  const viewer = new ViewerPageObject(app, screen, browser);
  const library = new LibraryPageObject(app, screen);
  await viewer.openOnPhone(saved.id);
  await expect(viewer.documentText("204 No Content")).toBeVisible({
    timeout: 30_000,
  });
  await viewer.phoneFooterButton("Search").click();
  const field = viewer.phonePanelField("Search");
  await expect(field).toBeVisible({ timeout: 20_000 });

  await library.chooseSearchMode("Search this page");
  await expect(field).toHaveAttribute("placeholder", "Search this page");
  await library.chooseSearchMode("Use text search");
  await expect(field).toHaveAttribute("placeholder", "Search or paste urls");
  await library.chooseSearchMode("Search this page");
  await expect(field).toHaveAttribute("placeholder", "Search this page");
  await library.chooseSearchMode("Use AI search");
  await expect(field).toHaveAttribute("placeholder", "Search or paste urls");
});

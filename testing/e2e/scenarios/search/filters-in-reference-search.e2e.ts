import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

describe("the filters over the reference search", () => {
  for (const width of [1280, 620]) {
    test(`close on a press beside them at ${width} px`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      await browser.setViewport({ width, height: 800 });
      const ask = new AskChatPageObject(app, screen, browser);
      await ask.goto();
      await ask.addReferenceButton.click();
      await expect(ask.referencePicker).toBeVisible();
      const filters = new FilterSidebarPageObject(app, screen);
      await filters.openFilters();
      await evidence.capture("reference-filters-open", undefined, {
        layout: true,
      });

      await new LibraryPageObject(app, screen).sortButton.click();

      await evidence.capture("reference-filters-pressed-beside", undefined, {
        layout: true,
      });
      await expect(filters.myLibraryRow).toBeHidden();
      await expect(ask.referencePicker).toBeVisible();
    });
  }
});

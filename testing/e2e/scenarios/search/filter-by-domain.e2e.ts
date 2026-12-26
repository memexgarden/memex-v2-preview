import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

describe("filter by domain", () => {
  test("the domain list follows the latest search text, and a domain lists only its pages", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const [wikipedia, mdn] = await saveCapturedPagesFromTwoDomains(account);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await expect(library.card(mdn.title)).toBeVisible();
    await expect(library.card(wikipedia.title)).toBeVisible();
    await sidebar.expandFilter("Domains");
    await expect(sidebar.domainRow("en.wikipedia.org")).toBeVisible();
    await expect(sidebar.domainRow("developer.mozilla.org")).toBeVisible();

    await sidebar.domainSearchField.fill("wikipedia");
    await sidebar.domainSearchField.fill("mozilla");

    await expect(sidebar.domainRow("developer.mozilla.org")).toBeVisible();
    await expect(sidebar.domainRow("en.wikipedia.org")).toBeHidden();

    await sidebar.domainRow("developer.mozilla.org").click();

    await expect(library.card(mdn.title)).toBeVisible();
    await expect(library.card(wikipedia.title)).toBeHidden();

    await sidebar.clearDomainsButton.click();

    await expect(library.card(wikipedia.title)).toBeVisible();
    await expect(library.card(mdn.title)).toBeVisible();
  });
});

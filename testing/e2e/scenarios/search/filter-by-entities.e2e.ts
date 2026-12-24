import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { enablePrivateBetaFeature, signIn, test } from "../../fixtures.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

const ENTITY_SEARCH = "**/api/v1/functions/search-named-entity-filter-options";
const LOAD_ERROR = "Could not load named entities";

// Only an AI extraction adds entities to an account, so the list stays empty.
describe("search the entity filter", () => {
  test("shows the failure of the current text only, and the next text loads", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    await enablePrivateBetaFeature(account, "namedEntityIndexing");
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    await library.goto();
    await sidebar.openFilters();
    await expect(sidebar.filterRow("Associated Named Entities")).toBeVisible();
    await sidebar.expandFilter("Associated Named Entities");
    await expect(sidebar.noEntitiesMessage).toBeVisible();
    const queries: string[] = [];
    const answered: string[] = [];
    let answerOlder = () => {};
    const olderAnswer = new Promise<void>((resolve) => {
      answerOlder = resolve;
    });
    await browser.route(ENTITY_SEARCH, async (route) => {
      const { query } = JSON.parse(route.request.postData ?? "{}");
      queries.push(query);
      if (query === "Reddit") await olderAnswer;
      if (query === "Amazon") {
        await route.continue();
      } else {
        await route.abort();
      }
      answered.push(query);
    });

    await sidebar.entitySearchField.fill("Reddit");
    await expect.poll(() => queries).toEqual(["Reddit"]);
    const newer = browser.waitForResponse(ENTITY_SEARCH);
    await sidebar.entitySearchField.fill("Amazon");
    expect((await newer).status).toBe(200);
    answerOlder();
    await expect.poll(() => answered).toContain("Reddit");
    await expect(library.notification(LOAD_ERROR)).toBeHidden();

    await sidebar.entitySearchField.fill("Claude");

    const failure = library.notification(LOAD_ERROR);
    await expect(failure).toBeVisible();
    await evidence.capture("entity-load-failed", failure, { layout: true });

    const next = browser.waitForResponse(ENTITY_SEARCH);
    await sidebar.entitySearchField.fill("Amazon");

    expect((await next).status).toBe(200);
    expect(queries).toEqual(["Reddit", "Amazon", "Claude", "Amazon"]);
    await expect(sidebar.noEntitiesMessage).toBeVisible();
  });
});

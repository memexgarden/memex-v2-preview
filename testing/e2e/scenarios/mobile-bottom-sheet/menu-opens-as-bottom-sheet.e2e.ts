import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, tagContent, test } from "../../fixtures.ts";
import { BottomSheetPageObject } from "../../page-objects/bottom-sheet-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import {
  PHONE_VIEWPORT,
  PhoneDashboardPageObject,
} from "../../page-objects/phone-dashboard-page-object.ts";
import { TagPickerPageObject } from "../../page-objects/tag-picker-page-object.ts";

// Real public pages; titles and URLs come from the live save.
const ARTICLE = "https://en.wikipedia.org/wiki/Tardigrade";
const PAGES = [
  "https://en.wikipedia.org/wiki/Photosynthesis",
  "https://en.wikipedia.org/wiki/Tardigrade",
];

describe("menus on a phone", () => {
  test("a tap on a card opens its actions as a sheet, and an action closes it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const seeded = await accounts.seeded("otherReader");
    const page = seeded.page(ARTICLE);
    await signIn(app, browser, seeded.account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    await dashboard.goto();
    await expect(dashboard.card(page.title!)).toBeVisible();

    await dashboard.tapCard(page.title!);

    await expect(sheets.cardActionsSheet).toBeVisible();
    for (const action of ["Annotate", "Tag", "Delete", "Copy URL", "Share"]) {
      await expect(sheets.cardAction(action)).toBeVisible();
    }
    // The phone layout replaces the desktop menu, it does not add a sheet to it.
    await expect(dashboard.cardActionsMenu(page.title!)).toBeHidden();

    await sheets.chooseCardAction("Copy URL");

    await expect(dashboard.message("Copied to clipboard")).toBeVisible();
    await expect(sheets.cardActionsSheet).toBeHidden();
    await expect(dashboard.card(page.title!)).toBeVisible();
  });

  test("Escape closes the actions sheet without acting on the item", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const seeded = await accounts.seeded("otherReader");
    const account = seeded.account;
    const page = seeded.page(ARTICLE);
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    await dashboard.goto();
    await dashboard.tapCard(page.title!);
    await expect(sheets.cardActionsSheet).toBeVisible();

    await sheets.dismissWithEscape("Memex bottom sheet");

    await expect(dashboard.card(page.title!)).toBeVisible();
    await expect(sheets.cardActionsSheet).toBeHidden();
    expect(
      await backend.rows(account, "user_content_entities", {
        content_id: `eq.${page.id}`,
      }),
    ).toHaveLength(1);
    // The sheet opens again after a dismissal.
    await dashboard.tapCard(page.title!);
    await expect(sheets.cardActionsSheet).toBeVisible();
  });

  test("deletes an item from its actions sheet after confirmation, and it stays gone after a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const {
      account,
      pages: [photosynthesis, tardigrade],
    } = await accounts.copy("library", { urls: PAGES });
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    const library = new LibraryPageObject(app, screen);
    await dashboard.goto();
    await expect(dashboard.card(tardigrade!.title!)).toBeVisible();
    const libraryRow = { content_id: `eq.${tardigrade!.id}` };
    expect(
      await backend.rows(account, "user_content_entities", libraryRow),
    ).toHaveLength(1);

    await dashboard.tapCard(tardigrade!.title!);
    await sheets.chooseCardAction("Delete");
    await library.confirmDelete();

    await expect(dashboard.card(photosynthesis!.title!)).toBeVisible();
    await expect(dashboard.card(tardigrade!.title!)).toBeHidden();
    await expect(sheets.cardActionsSheet).toBeHidden();
    await expect
      .poll(
        async () =>
          (await backend.rows(account, "user_content_entities", libraryRow))
            .length,
      )
      .toBe(0);
    expect(
      await backend.rows(account, "user_content_entities", {
        content_id: `eq.${photosynthesis!.id}`,
      }),
    ).toHaveLength(1);
    await browser.reload();
    await expect(dashboard.card(photosynthesis!.title!)).toBeVisible();
    await expect(dashboard.card(tardigrade!.title!)).toBeHidden();
  });

  test("Tag opens the picker as a sheet with its tags, and a chosen tag stays on the item", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const {
      account,
      pages: [page],
    } = await accounts.copy("library", { urls: [ARTICLE] });
    await tagContent(account, "Baking", []);
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    const picker = new TagPickerPageObject(screen);
    await dashboard.goto();

    await dashboard.tapCard(page!.title!);
    await sheets.chooseCardAction("Tag");

    await expect(sheets.sheet(page!.title!)).toBeVisible();
    await picker.search("Baking");
    await expect(picker.tagRow("Baking")).toBeVisible();
    await expect
      .poll(() => sheets.settledEdge(page!.title!, PHONE_VIEWPORT.height))
      .toBe("bottom");
    await evidence.capture("tag-picker-sheet", undefined, { layout: true });
    await picker.toggleTag("Baking");
    await sheets.dismissWithEscape(page!.title!);

    await expect(sheets.sheet(page!.title!)).toBeHidden();
    await expect(dashboard.cardTag(page!.title!, "Baking")).toBeVisible();
    await browser.reload();
    await expect(dashboard.cardTag(page!.title!, "Baking")).toBeVisible();
  });

  test("the sort menu opens as a sheet, and choosing an order closes it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const seeded = await accounts.seeded("otherReader");
    await signIn(app, browser, seeded.account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    await dashboard.goto();
    await expect(dashboard.sortButton).toHaveAccessibleName("Sort by Best");

    await dashboard.sortButton.click();

    await expect(sheets.sheet("Sort results")).toBeVisible();

    await sheets.menuChoice("Sort results", "Newest").click();

    await expect(dashboard.sortButton).toHaveAccessibleName("Sort by Newest");
    await expect(sheets.sheet("Sort results")).toBeHidden();
  });

  test("a swipe back to its edge closes the card and sort sheets", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const seeded = await accounts.seeded("otherReader");
    const page = seeded.page(ARTICLE);
    await signIn(app, browser, seeded.account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    await dashboard.goto();

    // An article tap has no button anchor and opens from the bottom.
    await dashboard.tapCard(page.title!);
    await expect(sheets.cardActionsSheet).toBeVisible();
    await sheets.swipeAway("Memex bottom sheet");
    await expect(dashboard.card(page.title!)).toBeVisible();
    await expect(sheets.cardActionsSheet).toBeHidden();

    // The sort button sits in the bottom bar, so its sheet slides in from the bottom.
    await dashboard.sortButton.click();
    await expect(sheets.sheet("Sort results")).toBeVisible();
    await sheets.swipeAway("Sort results");
    await expect(dashboard.sortButton).toHaveAccessibleName("Sort by Best");
    await expect(sheets.sheet("Sort results")).toBeHidden();
  });

  test("the filters and the account menu open as sheets, and Escape closes each", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const { account } = await accounts.seeded("empty");
    await signIn(app, browser, account);
    const dashboard = new PhoneDashboardPageObject(app, browser, screen);
    const sheets = new BottomSheetPageObject(screen);
    await dashboard.goto();

    for (const [trigger, sheetName] of [
      [dashboard.filtersButton, "Search filters"],
      [dashboard.settingsButton, "Account menu"],
    ] as const) {
      await trigger.click();
      await expect(sheets.sheet(sheetName)).toBeVisible();

      await sheets.dismissWithEscape(sheetName);

      // The account menu has its own "Settings" row, still on screen
      // while the sheet slides out: wait for the sheet to go first.
      await expect(sheets.sheet(sheetName)).toBeHidden();
      await expect(trigger).toBeVisible();
    }
  });
});

describe("the same menus on a desktop", () => {
  test("a card opens its actions as a menu, not a sheet", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const seeded = await accounts.seeded("otherReader");
    const page = seeded.page(ARTICLE);
    await signIn(app, browser, seeded.account);
    const library = new LibraryPageObject(app, screen);
    const sheets = new BottomSheetPageObject(screen);
    await library.goto();
    await expect(library.card(page.title!)).toBeVisible();

    await library.openCardActions(page.title!);

    await expect(library.cardActionsMenu(page.title!)).toBeVisible();
    await expect(sheets.cardActionsSheet).toBeHidden();
  });
});

import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { createView, signIn, testWithViews as test } from "../../fixtures.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { PHONE_VIEWPORT } from "../../page-objects/phone-dashboard-page-object.ts";
import { ViewEditorPageObject } from "../../page-objects/view-editor-page-object.ts";

// Real public pages; titles come from the live save. View names are user input.
const PAGES = [
  "https://en.wikipedia.org/wiki/Photosynthesis",
  "https://en.wikipedia.org/wiki/Tardigrade",
];

// Every request from the app to its backend.
const BACKEND = /\/api\/v1\//;

interface ViewRow {
  id: string;
  title: string;
  revision: number;
}

describe("edit a view", () => {
  test("renames the same view, leaves other views alone, and keeps the name after a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    viewOwners,
  }) => {
    const { account } = await accounts.copy("library", { urls: PAGES });
    viewOwners.track(account);
    const plants = await createView(account, "Plants", {
      type: "query",
      text: "chlorophyll",
    });
    const animals = await createView(account, "Animals", {
      type: "query",
      text: "cryptobiosis",
    });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    const editor = new ViewEditorPageObject(app, screen);
    await library.goto();

    await sidebar.chooseViewAction("Plants", "Edit");
    await expect(editor.nameField).toHaveValue("Plants");
    await editor.setName("Green plants");
    await editor.saveButton.click();

    await expect(editor.dialog).toBeHidden();
    await expect(sidebar.viewRow("Green plants")).toBeVisible();
    await expect(sidebar.viewRow("Animals")).toBeVisible();
    const [edited] = await backend.rows<ViewRow>(account, "views", {
      id: `eq.${plants.id}`,
    });
    expect(edited!.title).toBe("Green plants");
    const [untouched] = await backend.rows<ViewRow>(account, "views", {
      id: `eq.${animals.id}`,
    });
    expect(untouched!.title).toBe("Animals");
    await browser.reload();
    await sidebar.openViews();
    await expect(sidebar.viewRow("Green plants")).toBeVisible();
  });
});

describe("delete a view", () => {
  test("removes the view after confirmation and leaves the content", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    viewOwners,
  }) => {
    const {
      account,
      pages: [photosynthesis],
    } = await accounts.copy("library", { urls: PAGES });
    viewOwners.track(account);
    const plants = await createView(account, "Plants", {
      type: "query",
      text: "chlorophyll",
    });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    const editor = new ViewEditorPageObject(app, screen);
    await library.goto();

    await sidebar.chooseViewAction("Plants", "Edit");
    await editor.deleteButton.click();
    await expect(library.deleteConfirmation).toContainText(
      'Delete view "Plants"?',
    );
    await library.confirmAction();

    await expect(sidebar.viewRow("Plants")).toBeHidden();
    await expect(library.card(photosynthesis!.title!)).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await backend.rows(account, "views", {
              id: `eq.${plants.id}`,
            })
          ).length,
      )
      .toBe(0);
    expect(
      await backend.rows(account, "user_content_entities", {
        content_id: `eq.${photosynthesis!.id}`,
      }),
    ).toHaveLength(1);
    await browser.reload();
    await sidebar.openViews();
    await expect(sidebar.viewRow("Plants")).toBeHidden();
  });

  for (const isPhone of [false, true]) {
    test(`keeps the view and says so when the delete fails on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      backend,
      viewOwners,
      evidence,
    }) => {
      const account = await accounts.create();
      viewOwners.track(account);
      const plants = await createView(account, "Plants", {
        type: "query",
        text: "chlorophyll",
      });
      await signIn(app, browser, account);
      if (isPhone) await browser.setViewport(PHONE_VIEWPORT);
      const library = new LibraryPageObject(app, screen);
      const sidebar = new FilterSidebarPageObject(app, screen);
      const editor = new ViewEditorPageObject(app, screen, { isPhone });
      await library.goto();
      await sidebar.openFilters();
      await sidebar.chooseViewAction("Plants", "Edit");
      await editor.deleteButton.click();
      // The connection to the backend drops.
      await browser.route(BACKEND, (route) => route.abort());

      await library.confirmAction();

      await expect(editor.errorAlert).toBeVisible();
      await evidence.capture("view-deletion-failed", editor.dialog, {
        measure: { failure: editor.errorAlert },
      });
      await expect(editor.errorAlert).toHaveText(
        "The View could not be deleted. Try again.",
      );
      await browser.unroute(BACKEND);
      expect(
        await backend.rows(account, "views", { id: `eq.${plants.id}` }),
      ).toHaveLength(1);
    });
  }

  test("keeps the view when the delete is cancelled", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    viewOwners,
  }) => {
    const { account } = await accounts.copy("library", {
      urls: [PAGES[0]!],
    });
    viewOwners.track(account);
    const plants = await createView(account, "Plants", {
      type: "query",
      text: "chlorophyll",
    });
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const sidebar = new FilterSidebarPageObject(app, screen);
    const editor = new ViewEditorPageObject(app, screen);
    await library.goto();

    await sidebar.chooseViewAction("Plants", "Edit");
    await editor.deleteButton.click();
    await library.cancelDelete();
    await editor.closeButton.click();

    await expect(sidebar.viewRow("Plants")).toBeVisible();
    expect(
      await backend.rows(account, "views", { id: `eq.${plants.id}` }),
    ).toHaveLength(1);
  });
});

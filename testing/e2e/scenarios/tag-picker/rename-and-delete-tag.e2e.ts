import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  type BackendProbe,
  savePage,
  signIn,
  tagContent,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { TagFilterListPageObject } from "../../page-objects/tag-filter-list-page-object.ts";
import { TagPickerPageObject } from "../../page-objects/tag-picker-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// Real public pages; their titles are the ones Wikipedia serves.
const PAGE_URL = "https://en.wikipedia.org/wiki/Sourdough";
const PAGE_TITLE = "Sourdough - Wikipedia";
const SECOND_URL = "https://en.wikipedia.org/wiki/Kefir";
const TAG_ROWS = "**/user_tags?*";
const TAG_LIBRARY = "**/list_library_resources*";
const FAILED_DELETE = "Could not delete the tag. Connection failed. Try again.";

interface TagRow {
  id: string;
  name: string;
}

describe("rename a tag", () => {
  test("renames a tag everywhere it is used and keeps the same tag", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeVisible();

    await tags.rename("Baking", "Bread baking");

    await expect(tags.row("Bread baking")).toBeVisible();
    await expect(library.cardTag(PAGE_TITLE, "Bread baking")).toBeVisible();
    await expect
      .poll(async () => tagRows(backend, account, tag.id))
      .toEqual([{ id: tag.id, name: "Bread baking" }]);
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await expect(library.cardTag(PAGE_TITLE, "Bread baking")).toBeVisible();
    expect(await tagIdsOf(backend, account, page.id)).toEqual([tag.id]);
  });

  test("cancels a rename with Escape", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();

    await tags.chooseAction("Baking", "Edit");
    await tags.nameField.fill("Pastry");
    await tags.nameField.press("Escape");

    await expect(tags.nameField).toBeHidden();
    await expect(tags.row("Baking")).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeVisible();
    expect(await tagRows(backend, account, tag.id)).toEqual([
      { id: tag.id, name: "Baking" },
    ]);
  });

  test("refuses a name that another tag has", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    const other = await tagContent(account, "Fermentation", []);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();

    await tags.rename("Baking", "fermentation");

    // The refusal comes as an error dialog with a support link.
    await expect(
      tags.renameErrorDialog(
        "Tag name already exists for this user: fermentation",
      ),
    ).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeVisible();
    expect(await tagRows(backend, account, tag.id)).toEqual([
      { id: tag.id, name: "Baking" },
    ]);
    expect(await tagRows(backend, account, other.id)).toEqual([
      { id: other.id, name: "Fermentation" },
    ]);
  });

  test("renames from the tag picker of a result card", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const picker = new TagPickerPageObject(screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();
    await library.chooseCardAction(PAGE_TITLE, "Tag");
    await picker.search("Baking");
    await picker.tagRow("Baking").hover();
    await picker.tagActionsButton("Baking").click();

    await picker.rowMenuItem("Edit").click();

    await expect(tags.nameField).toBeVisible({ timeout: 5_000 });
    await tags.nameField.fill("Bread baking");
    await tags.nameField.press("Enter");
    await expect
      .poll(async () => tagRows(backend, account, tag.id))
      .toEqual([{ id: tag.id, name: "Bread baking" }]);
  });
});

describe("delete a tag", () => {
  test("deletes a tag from every item and keeps the other tags", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const second = await savePage(account, SECOND_URL);
    const removed = await tagContent(account, "Baking", [page.id, second.id]);
    const kept = await tagContent(account, "Fermentation", [second.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeVisible();

    await tags.chooseAction("Baking", "Delete");
    await expect(tags.deleteConfirmation).toContainText(
      'Delete tag "Baking"? This action is irreversible.',
    );
    await tags.confirmDelete();

    await expect(tags.row("Baking")).toBeHidden();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeHidden();
    await expect
      .poll(async () => tagRows(backend, account, removed.id))
      .toEqual([]);
    expect(await tagIdsOf(backend, account, page.id)).toEqual([]);
    expect(await tagIdsOf(backend, account, second.id)).toEqual([kept.id]);
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await expect(library.card(PAGE_TITLE)).toBeVisible();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeHidden();
    await expect(library.cardTag(second.title!, "Fermentation")).toBeVisible();
  });

  test("shows a message when the delete fails after the picker closed", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const account = await accounts.create();
    const [page] = await saveCapturedPagesFromTwoDomains(account);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const picker = new TagPickerPageObject(screen);
    const tags = new TagFilterListPageObject(screen);
    const viewer = new ViewerPageObject(app, screen);
    // The reader's Back button opens the library without a page load, so the
    // browser's Back closes the library and its picker the same way.
    await viewer.open(page.id);
    await viewer.backButton.click();
    await expect(library.card(page.title)).toBeVisible();
    let failDelete = () => {};
    const pickerClosed = new Promise<void>((resolve) => {
      failDelete = resolve;
    });
    let deletes = 0;
    await browser.route(TAG_ROWS, async (route) => {
      if (route.request.method !== "DELETE") return route.continue();
      deletes++;
      await pickerClosed;
      await route.abort();
    });
    await library.chooseCardAction(page.title, "Tag");
    await picker.search("Baking");
    await picker.tagRow("Baking").hover();
    await picker.tagActionsButton("Baking").click();
    await picker.rowMenuItem("Delete").click();
    await tags.confirmDelete();
    await expect.poll(() => deletes).toBe(1);

    await browser.back();
    await expect(tags.deleteConfirmation).toBeHidden();
    await expect(viewer.backButton).toBeVisible();
    failDelete();

    const message = library.notification(FAILED_DELETE);
    await expect(message).toBeVisible();
    await evidence.capture("failed-tag-delete", message, { layout: true });
    expect(await tagRows(backend, account, tag.id)).toEqual([
      { id: tag.id, name: "Baking" },
    ]);
  });

  test("shows the tag again when the delete and the next load fail", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
    evidence,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();
    await tags.chooseAction("Baking", "Delete");
    let failedLoads = 0;
    await browser.route(TAG_ROWS, (route) =>
      route.request.method === "DELETE" ? route.abort() : route.continue(),
    );
    await browser.route(TAG_LIBRARY, (route) => {
      failedLoads++;
      return route.abort();
    });

    await tags.confirmDelete();

    await expect(tags.deleteConfirmation).toContainText(FAILED_DELETE);
    await expect.poll(() => failedLoads).toBeGreaterThan(0);
    await evidence.capture("failed-tag-delete-dialog", tags.deleteConfirmation);
    await tags.cancelDelete();
    await expect(tags.row("Baking")).toBeVisible();
    await evidence.capture("tag-after-failed-delete", tags.row("Baking"), {
      layout: true,
    });
    expect(await tagRows(backend, account, tag.id)).toEqual([
      { id: tag.id, name: "Baking" },
    ]);
  });

  test("keeps the tag when the delete is cancelled", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const page = await savePage(account, PAGE_URL);
    const tag = await tagContent(account, "Baking", [page.id]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    const tags = new TagFilterListPageObject(screen);
    await library.goto();

    await tags.chooseAction("Baking", "Delete");
    await tags.cancelDelete();

    await expect(tags.deleteConfirmation).toBeHidden();
    await expect(tags.row("Baking")).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeEnabled();
    await expect(library.cardTag(PAGE_TITLE, "Baking")).toBeVisible();
    expect(await tagIdsOf(backend, account, page.id)).toEqual([tag.id]);
  });
});

async function tagRows(
  backend: BackendProbe,
  account: TestAccount,
  tagId: string,
): Promise<TagRow[]> {
  return backend.rows<TagRow>(account, "user_tags", {
    select: "id,name",
    id: `eq.${tagId}`,
  });
}

async function tagIdsOf(
  backend: BackendProbe,
  account: TestAccount,
  contentId: string,
): Promise<string[]> {
  const rows = await backend.rows<{ tag_id: string }>(
    account,
    "user_content_entity_tags",
    { select: "tag_id", content_entity_id: `eq.${contentId}` },
  );
  return rows.map((row) => row.tag_id).sort();
}

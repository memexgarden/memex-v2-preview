import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  type BackendProbe,
  createView,
  deleteView,
  enablePrivateBetaFeature,
  signIn,
  switchAccount,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import {
  saveCapturedPagesFromTwoDomains,
  waitUntilSearchable,
} from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { ViewShareDialogPageObject } from "../../page-objects/view-share-dialog-page-object.ts";

const VIEW_TITLE = "Bread reading";
// Only in the text of the recorded Wikipedia page.
const WIKIPEDIA_BODY_WORD = "puggles";

describe("open a view without a key", () => {
  test("the owner turns keyless access on and off, and the choice survives a reload", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create();
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const appShell = new AppShellPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await expect(sharing.dialogHeading(VIEW_TITLE)).toBeVisible();
      await expect(sharing.keylessSwitch).not.toBeChecked();

      await sharing.keylessSwitch.click();

      await expect(sharing.keylessSwitch).toBeChecked();
      await expect
        .poll(async () => (await publicRows(backend, owner, view.id)).length)
        .toBe(1);
      await browser.reload();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await sharing.openShareDialog(VIEW_TITLE);
      await expect(sharing.keylessSwitch).toBeChecked();

      await sharing.keylessSwitch.click();

      await expect(sharing.keylessSwitch).not.toBeChecked();
      await expect
        .poll(async () => (await publicRows(backend, owner, view.id)).length)
        .toBe(0);
      await browser.reload();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await sharing.openShareDialog(VIEW_TITLE);
      await expect(sharing.keylessSwitch).not.toBeChecked();
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("a signed-out visitor opens the view by its plain address while keyless access is on", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await accounts.create();
    await enablePrivateBetaFeature(owner, "sharingViews");
    const pages = await saveCapturedPagesFromTwoDomains(owner);
    await waitUntilSearchable(pages);
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.keylessSwitch.click();
      await expect(sharing.keylessSwitch).toBeChecked();

      await switchAccount(app, browser, null);
      await sharing.openView(view.id);

      const [wikipedia, mdn] = pages;
      await expect(library.card(wikipedia.title)).toBeVisible();
      await expect(library.card(mdn.title)).toBeVisible();
      // No dialog covers the view, also on a server without an AI key.
      await library.search(WIKIPEDIA_BODY_WORD);
      await expect(library.card(mdn.title)).toBeHidden();
      await expect(library.card(wikipedia.title)).toBeVisible();
      await expect(screen.getByRole("dialog")).toBeHidden();
      await expect(
        sharing.viewMessage(/Memex could not complete the request/),
      ).toBeHidden();
    } finally {
      await deleteView(owner, view.id);
    }
  });
});

async function publicRows(
  backend: BackendProbe,
  owner: TestAccount,
  viewId: string,
): Promise<{ id: string }[]> {
  return backend.rows<{ id: string }>(owner, "shared_resources", {
    select: "id",
    access_mode: "eq.public",
    or: `(view_id.eq.${viewId},resource_id.eq.${viewId})`,
  });
}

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
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { FilterSidebarPageObject } from "../../page-objects/filter-sidebar-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import {
  PHONE_VIEWPORT,
  PhoneDashboardPageObject,
} from "../../page-objects/phone-dashboard-page-object.ts";
import { ViewShareDialogPageObject } from "../../page-objects/view-share-dialog-page-object.ts";

const VIEW_TITLE = "Bread reading";

const SHARING_WRITES =
  /\/(?:share-view|delete-shared-view-link|set_view_public)(?:\?|$)/;

interface SharedResourceRow {
  id: string;
  access_mode: string;
}

describe("share a view by link", () => {
  test("creates a read link that another account opens", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    const recipient = await accounts.create({ name: "Ben Reader" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const [page] = await saveCapturedPagesFromTwoDomains(owner);
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await expect(sharing.noLinksMessage).toBeVisible();
      await expect(sharing.permissionSelect).toHaveText("Read Access");

      await sharing.createLinkButton.click();

      await expect(sharing.linkAddresses).toHaveCount(1);
      await expect(sharing.noLinksMessage).toBeHidden();
      await expect
        .poll(async () => linkRows(backend, owner, view.id))
        .toEqual([expect.objectContaining({ access_mode: "public_link" })]);
      const address = await linkAddress(sharing);
      expect(address.pathname).toBe(`/views/${view.id}`);

      await switchAccount(app, browser, recipient);
      await app.open(`${address.pathname}${address.search}`);

      await expect(library.card(page.title)).toBeVisible();
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("creates a collaboration link", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);

      await sharing.choosePermission("Collaboration Access");
      await sharing.createLinkButton.click();

      await expect(sharing.linkAddresses).toHaveCount(1);
      await expect
        .poll(async () => linkRows(backend, owner, view.id))
        .toEqual([
          expect.objectContaining({
            access_mode: "public_link_contribute",
          }),
        ]);
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("revokes a link, and the link no longer opens the view", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    const recipient = await accounts.create({ name: "Ben Reader" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const [page] = await saveCapturedPagesFromTwoDomains(owner);
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.createLinkButton.click();
      await expect(sharing.linkAddresses).toHaveCount(1);
      const address = await linkAddress(sharing);

      await sharing.removeLinkButtons.click();
      await expect(sharing.removeConfirmation).toContainText(
        "Everyone using it will lose access to this View",
      );
      await sharing.confirmRemoveLink();

      await expect(sharing.noLinksMessage).toBeVisible();
      await expect
        .poll(async () => linkRows(backend, owner, view.id))
        .toEqual([]);
      await switchAccount(app, browser, recipient);
      await app.open(`${address.pathname}${address.search}`);
      // The app's text, observed in a run.
      await expect(
        sharing.viewMessage(/Shared invite not found.*has been revoked/),
      ).toBeVisible();
      await expect(library.card(page.title)).toBeHidden();
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("keeps the link when the removal is cancelled", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.createLinkButton.click();
      await expect(sharing.linkAddresses).toHaveCount(1);

      await sharing.removeLinkButtons.click();
      await sharing.cancelRemoveLink();

      await expect(sharing.removeConfirmation).toBeHidden();
      await expect(sharing.linkAddresses).toHaveCount(1);
      expect((await linkRows(backend, owner, view.id)).length).toBe(1);
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("says in plain words that a link or an access change failed", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.createLinkButton.click();
      await expect(sharing.linkAddresses).toHaveCount(1);
      await browser.route(SHARING_WRITES, (route) => route.abort());

      await sharing.createLinkButton.click();
      await expect(
        sharing.message("Could not create the View link. Try again."),
      ).toBeVisible();

      await sharing.keylessSwitch.click();
      await expect(
        sharing.message(
          "Could not change the access to your View. The earlier access may still apply.",
        ),
      ).toBeVisible();
      await expect(sharing.keylessSwitch).not.toBeChecked();

      await sharing.removeLinkButtons.click();
      await sharing.confirmRemoveLink();
      await expect(
        sharing.message(
          "Could not remove the link of your View. The link may still work.",
        ),
      ).toBeVisible();
      await expect(sharing.linkAddresses).toHaveCount(1);
    } finally {
      await browser.unroute(SHARING_WRITES);
      await deleteView(owner, view.id);
    }
  });

  test("fits the share dialog on a phone, with the access switch in reach", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const phone = new PhoneDashboardPageObject(app, browser, screen);
      const sidebar = new FilterSidebarPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await phone.goto();
      await sidebar.openFilters();
      await sidebar.chooseViewAction(VIEW_TITLE, "Share");
      await sharing.createLinkButton.click();
      await expect(sharing.linkAddresses).toHaveCount(1);

      await expect
        .poll(() => sharing.dialogEdges())
        .toEqual({ left: 0, right: PHONE_VIEWPORT.width });
      await sharing.keylessSwitch.click();
      await expect(sharing.keylessSwitch).toBeChecked();
    } finally {
      await deleteView(owner, view.id);
    }
  });

  test("lists an active link after a reload, so the owner can copy or revoke it", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const owner = await accounts.create({ name: "Ada Baker" });
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signIn(app, browser, owner);
      const library = new LibraryPageObject(app, screen);
      const appShell = new AppShellPageObject(app, screen);
      const sharing = new ViewShareDialogPageObject(app, screen);
      await library.goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.createLinkButton.click();
      await expect(sharing.linkAddresses).toHaveCount(1);
      await expect
        .poll(async () => (await linkRows(backend, owner, view.id)).length)
        .toBe(1);

      await browser.reload();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await expect(appShell.accountMenuButton).toBeEnabled();
      await sharing.openShareDialog(VIEW_TITLE);

      await expect(sharing.linkAddresses).toHaveCount(1);
      await expect(sharing.noLinksMessage).toBeHidden();
    } finally {
      await deleteView(owner, view.id);
    }
  });
});

async function linkAddress(sharing: ViewShareDialogPageObject): Promise<URL> {
  const text = await sharing.linkAddresses.textContent();
  return new URL((text ?? "").trim());
}

async function linkRows(
  backend: BackendProbe,
  owner: TestAccount,
  viewId: string,
): Promise<SharedResourceRow[]> {
  return backend.rows<SharedResourceRow>(owner, "shared_resources", {
    select: "id,access_mode",
    access_mode: "in.(public_link,public_link_contribute)",
    or: `(view_id.eq.${viewId},resource_id.eq.${viewId})`,
  });
}

import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  createView,
  enablePrivateBetaFeature,
  signIn,
  type TestAccount,
  test,
} from "../../fixtures.ts";
import { storedXHandle, storeXHandle } from "../../fixtures-profile.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { SecondTabPageObject } from "../../page-objects/second-tab-page-object.ts";
import { ShareDisplayNameGatePageObject } from "../../page-objects/share-display-name-gate-page-object.ts";
import { ViewShareDialogPageObject } from "../../page-objects/view-share-dialog-page-object.ts";

const VIEW_TITLE = "Bread reading";
const X_HANDLE = "ada_bakes";

/** An account without a name gets the form before its first shared link. */
async function openNameForm({
  app,
  browser,
  screen,
  owner,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  owner: TestAccount;
}): Promise<ShareDisplayNameGatePageObject> {
  await enablePrivateBetaFeature(owner, "sharingViews");
  await createView(owner, VIEW_TITLE, { type: "library" });
  await signIn(app, browser, owner);
  const sharing = new ViewShareDialogPageObject(app, screen);
  const form = new ShareDisplayNameGatePageObject(app, screen);
  await new LibraryPageObject(app, screen).goto();
  await sharing.openShareDialog(VIEW_TITLE);
  await sharing.createLinkButton.click();
  await expect(form.dialog).toBeVisible();
  return form;
}

const createOwner = (accounts: Accounts) => accounts.create({ name: "" });

describe("the X account in the form for a display name", () => {
  test("closes the form after another account signed in, and keeps the X account of the first", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await createOwner(accounts);
    const next = await accounts.create();
    await storeXHandle(owner, X_HANDLE);
    const form = await openNameForm({ app, browser, screen, owner });
    await form.openSocialLinks();
    await expect(form.xHandleField).toHaveValue(X_HANDLE);
    const [formTab] = browser.tabs();

    await new SecondTabPageObject(app, browser, screen).switchAccount(next);
    await formTab!.activate();

    await expect(form.dialog).toBeHidden({ timeout: 20_000 });
    expect(await storedXHandle(owner)).toBe(X_HANDLE);
    expect(await storedXHandle(next)).toBeNull();
  });

  test("removes the verified X account with Unlink", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await createOwner(accounts);
    await storeXHandle(owner, X_HANDLE);
    const form = await openNameForm({ app, browser, screen, owner });
    await form.openSocialLinks();
    await expect(form.xHandleField).toHaveValue(X_HANDLE);

    await form.unlinkXButton.click();

    await expect(form.verifyXHandleButton).toBeVisible();
    expect(await storedXHandle(owner)).toBeNull();
  });

  test("opens the X window with Fetch from, and says when the person closes it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const owner = await createOwner(accounts);
    const form = await openNameForm({ app, browser, screen, owner });
    const [formTab] = browser.tabs();

    const window = await browser.waitForPopup(() =>
      form.fetchFromXButton.click(),
    );
    await window.close();

    await formTab!.activate();
    await expect(
      form.message("X account linking window was closed"),
    ).toBeVisible();
    expect(await storedXHandle(owner)).toBeNull();
  });
});

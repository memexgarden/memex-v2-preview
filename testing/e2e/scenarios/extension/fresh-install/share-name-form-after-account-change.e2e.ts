import { expect } from "e2e";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import {
  createLibraryView,
  enableViewSharing,
} from "../../../extension/page-status-fixtures.ts";
import { ExtensionPairingPageObject } from "../../../page-objects/extension-pairing-page-object.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";
import { FilterSidebarPageObject } from "../../../page-objects/filter-sidebar-page-object.ts";
import { SecondTabPageObject } from "../../../page-objects/second-tab-page-object.ts";
import { ShareDisplayNameGatePageObject } from "../../../page-objects/share-display-name-gate-page-object.ts";
import { ViewShareDialogPageObject } from "../../../page-objects/view-share-dialog-page-object.ts";

const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204";
const VIEW_TITLE = "Bread reading";
const DRAFT_NAME = "Ada Baker";

test("the sidebar closes the name form of a shared view after another account signs in", async ({
  app,
  browser,
  screen,
  extension,
  evidence,
}) => {
  const { namespace } = extension;
  // An account without a name gets the form before its first shared link.
  const first = await createExtensionTestAccount(namespace, "");
  const secondName = "Second Tester";
  const second = await createExtensionTestAccount(namespace, secondName);
  await enableViewSharing(namespace, first);
  await createLibraryView(namespace, first, VIEW_TITLE);
  await extension.openOptions(browser, "auth");
  await new ExtensionSignInPageObject(screen).logInWithEmail(
    first.email,
    first.password,
  );
  await browser.waitForURL(`${namespace.serverOrigin}/dashboard`);
  await extension.openWebsite(browser, PAGE_URL);
  await browser.keyboard.press("Alt+n");
  const inPage = extension.inPage(browser);
  await new ExtensionSidebarPageObject(inPage).myLibrary.tap();
  await new FilterSidebarPageObject(app, inPage).openFilters();
  const sharing = new ViewShareDialogPageObject(app, inPage);
  const form = new ShareDisplayNameGatePageObject(app, inPage);
  await sharing.openShareDialog(VIEW_TITLE);
  await sharing.createLinkButton.click();
  await expect(form.dialog).toBeVisible();
  await form.displayNameField.fill(DRAFT_NAME);
  await evidence.capture("form-of-first-account");
  const [websiteTab] = browser.tabs();

  // The extension takes the account of the web app when a person selects
  // "Sign in" on the Memex servers page. The open page stays as it is.
  await new SecondTabPageObject(app, browser, screen).switchAccount({
    ...second,
    name: secondName,
  });
  await extension.openOptions(browser, "instances");
  await new ExtensionServersPageObject(screen).signIn.tap();
  const signInPage = async () =>
    (await extension.openTabUrls()).find((url) =>
      url.includes("/auth/extension-pairing?nonce="),
    );
  await expect.poll(signInPage, { timeout: 15_000 }).toBeTruthy();
  await browser.goto((await signInPage())!);
  const pairing = new ExtensionPairingPageObject(app, screen);
  await pairing.connect.tap();
  await expect(pairing.connected).toBeVisible();
  await expect
    .poll(
      async () =>
        (await extension.storedServers()).accounts[namespace.serverOrigin],
      { timeout: 30_000 },
    )
    .toBe(second.email);
  await websiteTab!.activate();

  await evidence.capture("sidebar-after-account-change");
  await expect(form.dialog).toBeHidden();
  await expect(sharing.dialogHeading(VIEW_TITLE)).toBeHidden();
  await expect(inPage.getByText(VIEW_TITLE)).toBeHidden();
});

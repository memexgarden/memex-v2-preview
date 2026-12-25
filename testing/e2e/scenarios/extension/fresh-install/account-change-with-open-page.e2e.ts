import { expect } from "e2e";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import { ExtensionHighlightTooltipPageObject } from "../../../page-objects/extension-highlight-tooltip-page-object.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionPairingPageObject } from "../../../page-objects/extension-pairing-page-object.ts";
import { ExtensionServersPageObject } from "../../../page-objects/extension-servers-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";
import { SecondTabPageObject } from "../../../page-objects/second-tab-page-object.ts";

// A real public page that the first account highlights and writes a note on.
const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204";
const NOTE = "Why does a 204 carry no body?";
const DRAFT = "Ask the team about the empty answer";

test("an open page shows nothing of the first account after another account signs in", async ({
  app,
  browser,
  screen,
  extension,
  evidence,
}) => {
  const { namespace } = extension;
  const first = await createExtensionTestAccount(namespace);
  const secondName = "Second Tester";
  const second = await createExtensionTestAccount(namespace, secondName);
  await extension.openOptions(browser, "auth");
  await new ExtensionSignInPageObject(screen).logInWithEmail(
    first.email,
    first.password,
  );
  await browser.waitForURL(`${namespace.serverOrigin}/dashboard`);
  await extension.openWebsite(browser, PAGE_URL);
  const host = new ExtensionHostPageObject(browser);
  await host.dragSelectFirstLine(host.firstParagraph);
  await new ExtensionHighlightTooltipPageObject(
    extension.inPage(browser),
  ).highlight.tap();
  await expect(host.highlights.first()).toBeVisible();
  await browser.keyboard.press("Alt+n");
  const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
  await sidebar.addNote(NOTE);
  await expect(sidebar.inPage.getByText(NOTE)).toBeVisible();
  await expect(sidebar.saved).toBeVisible({ timeout: 30_000 });
  await sidebar.noteEditor.tap();
  await sidebar.noteEditor.pressSequentially(DRAFT);
  await expect(sidebar.inPage.getByText(DRAFT)).toBeVisible();
  await evidence.capture("page-of-first-account");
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

  await evidence.capture("page-after-account-change");
  await expect(host.highlights).toHaveCount(0);
  await expect(sidebar.inPage.getByText(NOTE)).toBeHidden();
  await expect(sidebar.inPage.getByText(DRAFT)).toBeHidden();
  // The same sidebar works for the next account, which has not saved the page.
  await browser.keyboard.press("Alt+n");
  await expect(sidebar.noteEditor).toHaveText("");
  await expect(sidebar.savePage).toBeVisible();
  await expect(sidebar.inPage.getByText(NOTE)).toBeHidden();
  await evidence.capture("page-of-next-account");
});

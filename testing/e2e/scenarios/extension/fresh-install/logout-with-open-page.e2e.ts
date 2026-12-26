import { expect } from "e2e";
import {
  createExtensionTestAccount,
  test,
} from "../../../extension/fixtures.ts";
import { ExtensionHighlightTooltipPageObject } from "../../../page-objects/extension-highlight-tooltip-page-object.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { ExtensionSignInPageObject } from "../../../page-objects/extension-sign-in-page-object.ts";

// A real public page that the person highlights and writes a note on.
const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204";
const NOTE = "Why does a 204 carry no body?";

test("a logout in the sidebar leaves the website open without the person's highlight and note", async ({
  browser,
  screen,
  extension,
  evidence,
}) => {
  const { namespace } = extension;
  const account = await createExtensionTestAccount(namespace);
  await extension.openOptions(browser, "auth");
  await new ExtensionSignInPageObject(screen).logInWithEmail(
    account.email,
    account.password,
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
  await expect(sidebar.note(NOTE)).toBeVisible();
  await expect(sidebar.saved).toBeVisible({ timeout: 30_000 });
  await expect(sidebar.notesCount(2)).toBeVisible();
  await evidence.capture("page-before-logout");

  await sidebar.logOut();

  await expect
    .poll(async () => (await extension.storedServers()).accounts)
    .toEqual({});
  await expect(host.firstParagraph).toBeVisible();
  await expect(browser).toHaveURL(PAGE_URL);
  await expect(host.highlights).toHaveCount(0);
  await expect(sidebar.note(NOTE)).toHaveCount(0);
  await expect(sidebar.notesCount(2)).toHaveCount(0);
  await expect(sidebar.noteEditor).toHaveCount(0);
  await evidence.capture("page-after-logout");
});

test("after a logout in a narrow window the Tab key finds no button of the sidebar", async ({
  browser,
  screen,
  extension,
}) => {
  const { namespace } = extension;
  const account = await createExtensionTestAccount(namespace);
  await extension.openOptions(browser, "auth");
  await new ExtensionSignInPageObject(screen).logInWithEmail(
    account.email,
    account.password,
  );
  await browser.waitForURL(`${namespace.serverOrigin}/dashboard`);
  await extension.openWebsite(browser, PAGE_URL);
  await browser.setViewport({ width: 390, height: 844 });
  await browser.keyboard.press("Alt+n");
  const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
  await expect(sidebar.noteEditor).toBeVisible();

  await sidebar.logOut();

  await expect
    .poll(async () => (await extension.storedServers()).accounts)
    .toEqual({});
  await expect(sidebar.noteEditor).toHaveCount(0);
  await expect(browser).toHaveURL(PAGE_URL);
  const host = new ExtensionHostPageObject(browser);
  expect(await host.tabStopsInMemex()).toEqual([]);
});

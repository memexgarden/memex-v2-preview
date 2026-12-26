import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

const STATUS_PAGES =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status";

test("auto mode asks for the update permission, and a request that Chrome refuses is reported and can be repeated", async ({
  browser,
  extension,
  signedInExtension,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  await extension.openWebsite(browser, `${STATUS_PAGES}/428`);
  const inPage = extension.inPage(browser);
  const sidebar = new ExtensionSidebarPageObject(inPage);
  await new ExtensionRibbonPageObject(inPage, browser).open();
  await extension.announceUpdateToOpenTabs();

  // The page reloads and asks for the permission.
  await sidebar.enableAutoMode.tap();
  const permissionPages = async () =>
    (await extension.openTabUrls()).filter((url) =>
      url.includes("request_permissions=auto-update"),
    ).length;
  await expect(sidebar.grantUpdatePermission).toBeVisible({ timeout: 30_000 });

  const windows = await extension.refuseNewWindows();
  try {
    await sidebar.grantUpdatePermission.tap();

    await expect(
      sidebar.notificationNamed(
        "Could not get the permission for automatic updates.",
      ),
    ).toBeVisible();
    await expect(sidebar.grantUpdatePermission).toBeVisible();
    expect(await permissionPages()).toBe(0);
  } finally {
    await windows.restore();
  }

  await sidebar.grantUpdatePermission.tap();
  await expect.poll(permissionPages).toBe(1);
  await expect(sidebar.grantUpdatePermission).toBeHidden();
});

test("auto mode that an old tab cannot turn on is reported, and the tab does not reload", async ({
  browser,
  extension,
  signedInExtension,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  await extension.openWebsite(browser, `${STATUS_PAGES}/451`);
  const inPage = extension.inPage(browser);
  const ribbon = new ExtensionRibbonPageObject(inPage, browser);
  const sidebar = new ExtensionSidebarPageObject(inPage);
  await ribbon.open();
  const loadedAt = () => browser.evaluate(() => performance.timeOrigin);
  const before = await loadedAt();

  // The extension updates under the open tab (prerequisite).
  await extension.unloadFromOpenTabs();
  await ribbon.savePage.tap();
  await expect(sidebar.enableAutoMode).toBeVisible();
  await sidebar.enableAutoMode.tap();

  await expect(
    sidebar.notificationNamed("Could not turn on auto mode."),
  ).toBeVisible();
  expect(await loadedAt()).toBe(before);
});

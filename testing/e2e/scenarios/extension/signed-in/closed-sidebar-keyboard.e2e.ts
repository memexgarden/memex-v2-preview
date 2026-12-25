import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

// No other scenario may save this page: then its standby would not stay.
const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/505";

for (const { width, height, closedStops } of [
  { width: 390, height: 844, closedStops: [] },
  { width: 1280, height: 720, closedStops: ["Open Memex actions"] },
])
  test(`the Tab key reaches the sidebar's buttons only while it is open at ${width} px`, async ({
    browser,
    extension,
    signedInExtension,
  }) => {
    expect(signedInExtension.id).toBeTruthy();
    await extension.openWebsite(browser, PAGE_URL);
    await browser.setViewport({ width, height });
    const host = new ExtensionHostPageObject(browser);
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
    // Only a wide window has the corner button. First it is the one of the
    // standby, and after the first use the one of the sidebar.
    await expect.poll(() => host.tabStopsInMemex()).toEqual(closedStops);
    expect(await host.hasOnlyStandby()).toBe(true);

    await browser.keyboard.press("Alt+n");
    await expect(sidebar.noteEditor).toBeVisible();
    expect(await host.hasOnlyStandby()).toBe(false);
    expect(await host.tabStopsInMemex()).toContain("Close sidebar");

    await sidebar.closeSidebar.tap();
    await expect.poll(() => host.tabStopsInMemex()).toEqual(closedStops);
  });

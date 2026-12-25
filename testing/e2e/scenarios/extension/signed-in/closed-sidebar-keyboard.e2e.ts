import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionHostPageObject } from "../../../page-objects/extension-host-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";

const PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/208";

for (const size of [
  { width: 390, height: 844 },
  { width: 1280, height: 720 },
])
  test(`the Tab key reaches the sidebar's buttons only while it is open at ${size.width} px`, async ({
    browser,
    extension,
    signedInExtension,
  }) => {
    expect(signedInExtension.id).toBeTruthy();
    await extension.openWebsite(browser, PAGE_URL);
    await browser.setViewport(size);
    const host = new ExtensionHostPageObject(browser);
    const sidebar = new ExtensionSidebarPageObject(extension.inPage(browser));
    // A wide window has the corner button, which keeps its place.
    const stopsBefore = await host.tabStopsInMemex();

    await browser.keyboard.press("Alt+n");
    await expect(sidebar.noteEditor).toBeVisible();
    expect(await host.tabStopsInMemex()).toBeGreaterThan(stopsBefore);

    await sidebar.closeSidebar.tap();
    await expect.poll(() => host.tabStopsInMemex()).toBe(stopsBefore);
  });

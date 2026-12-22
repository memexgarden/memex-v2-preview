import { expect } from "e2e";
import { test } from "../../../extension/fixtures.ts";
import { ExtensionRibbonPageObject } from "../../../page-objects/extension-ribbon-page-object.ts";
import { ExtensionSidebarPageObject } from "../../../page-objects/extension-sidebar-page-object.ts";
import { InPageUiSettingsPageObject } from "../../../page-objects/in-page-ui-settings-page-object.ts";

// The trigger's position and size are device settings (kept in the
// browser), so the persisted proof is that they survive a reload. The test
// puts the defaults (Bottom, Medium) back at the end: later scenarios share
// the profile.
test("moving the Memex corner trigger to the top and making it large takes effect on the page and stays after a reload", async ({
  browser,
  extension,
  signedInExtension,
  evidence,
}) => {
  expect(signedInExtension.id).toBeTruthy();
  const pageUrl =
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/502";
  await extension.openWebsite(browser, pageUrl);
  const inPage = extension.inPage(browser);
  const ribbon = new ExtensionRibbonPageObject(inPage, browser);
  const sidebar = new ExtensionSidebarPageObject(inPage);
  const settings = new InPageUiSettingsPageObject(inPage);
  const viewportHeight = await browser.evaluate(() => window.innerHeight);
  const triggerBox = async () => {
    const box = await ribbon.trigger.boundingBox();
    if (!box) throw new Error("The corner trigger has no box");
    return box;
  };

  await ribbon.reveal();
  await evidence.capture("corner-trigger", ribbon.trigger, { scale: 1 });

  // The round surface leaves the same gap below the button as beside it.
  // An oval one is taller, which lifts the button off the bottom edge.
  const pageWidth = await browser.evaluate(
    () => document.documentElement.clientWidth,
  );
  await expect
    .poll(async () => {
      const box = await triggerBox();
      const right = pageWidth - (box.x + box.width);
      const bottom = viewportHeight - (box.y + box.height);
      return Math.abs(bottom - right);
    })
    .toBeLessThan(1);

  // Default: the trigger sits in the bottom corner.
  const before = await triggerBox();
  expect(before.y).toBeGreaterThan(viewportHeight / 2);

  const openInPageSettings = async () => {
    await browser.keyboard.press("Alt+n");
    await sidebar.settings.tap();
    await settings.inPageUiSection.tap();
    await expect(settings.triggerPosition).toBeVisible();
  };
  const closeSettingsAndSidebar = async () => {
    await settings.close.tap();
    await expect(settings.dialog).toBeHidden();
    await sidebar.closeSidebar.tap();
    await expect(ribbon.trigger).toBeVisible();
  };

  try {
    await openInPageSettings();
    await settings.choose(settings.triggerPosition, "Top");
    await settings.choose(settings.triggerSize, "Large");
    await expect(settings.triggerPosition).toHaveText("Top");
    await expect(settings.triggerSize).toHaveText("Large");
    await closeSettingsAndSidebar();

    // Visible: the trigger is now in the top corner, and bigger.
    await expect
      .poll(async () => (await triggerBox()).y)
      .toBeLessThan(viewportHeight / 2);
    const after = await triggerBox();
    expect(after.height).toBeGreaterThan(before.height);

    // After a reload it is still at the top and large.
    await extension.openWebsite(browser, pageUrl);
    const reloaded = await triggerBox();
    expect(reloaded.y).toBeLessThan(viewportHeight / 2);
    expect(reloaded.height).toBe(after.height);
    // The ribbon still opens from there.
    await ribbon.open();
    await expect(ribbon.savePage).toBeVisible();
    await ribbon.leave();
  } finally {
    await extension.openWebsite(browser, pageUrl);
    await openInPageSettings();
    await settings.choose(settings.triggerPosition, "Bottom");
    await settings.choose(settings.triggerSize, "Medium");
    await closeSettingsAndSidebar();
  }
  expect((await triggerBox()).y).toBeGreaterThan(viewportHeight / 2);
});

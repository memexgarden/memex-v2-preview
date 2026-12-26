import { expect } from "e2e";
import { test } from "../../../../extension/fixtures.ts";
import { ExtensionSidebarPageObject } from "../../../../page-objects/extension-sidebar-page-object.ts";
import { ExtensionXPostPageObject } from "../../../../page-objects/extension-x-post-page-object.ts";

// The same public X post as bookmark-post.e2e.ts, which also needs
// E2E_EXTENSION_USER_AGENT. A test backend has no access to X, so the save of
// the post fails after the extension sent it.
const POST_URL = "https://x.com/anomalyco/status/2131079724319506701";

for (const width of [390, 500])
  test(`a person reads both messages of a failed save over the open sidebar at ${width} px`, async ({
    browser,
    screen,
    extension,
    signedInExtension,
    evidence,
  }) => {
    expect(signedInExtension.id).toBeTruthy();
    await extension.openWebsite(browser, POST_URL);
    await browser.setViewport({ width, height: 844 });
    const inPage = extension.inPage(browser);
    const post = new ExtensionXPostPageObject(screen, inPage);
    await post.bookmark.tap();
    await browser.keyboard.press("Alt+n");
    const sidebar = new ExtensionSidebarPageObject(inPage);
    await expect(sidebar.noteEditor).toBeVisible();

    // A hover needs the button to be on top, and it keeps the message open.
    await post.chatWithSupport.hover();
    await expect(post.dismissFailedSave).toBeVisible();
    await evidence.capture("failed-save", undefined, { layout: true });
    const error = (await post.saveError.boundingBox())!;
    const notification = (await post.dismissFailedSave.boundingBox())!;
    expect(error.y).toBeGreaterThan(notification.y + notification.height);
    expect(error.x).toBeGreaterThanOrEqual(0);
    expect(error.x + error.width).toBeLessThanOrEqual(width);
    expect(error.y + error.height).toBeLessThanOrEqual(844);
    await post.dismissFailedSave.tap();
    await expect(post.dismissFailedSave).toBeHidden();
    await expect(post.saveError).toBeVisible();
  });

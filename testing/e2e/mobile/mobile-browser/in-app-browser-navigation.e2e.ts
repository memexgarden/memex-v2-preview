// Workflow: in-app-browser-link-navigation (testing/e2e/coverage-plan/mobile.md).
import { describe } from "@e2e-dev/mobile";
import { expect } from "e2e";
import { launchSignedIn, savePage, test } from "../fixtures.ts";
import { InAppBrowserPageObject } from "../../page-objects/mobile/in-app-browser-page-object.ts";
import { MobileDashboardPageObject } from "../../page-objects/mobile/mobile-dashboard-page-object.ts";

// A real, stable public article whose lead links to another article.
const ARTICLE_URL = "https://en.wikipedia.org/wiki/Photosynthesis";
// The link text in the live article's lead; it links to /wiki/Light_energy,
// which redirects to the live page titled "Radiant energy - Wikipedia"
// (both read from en.wikipedia.org on 2026-12-08).
const LINK_TEXT = "light energy";
const LINKED_PAGE = "Radiant energy - Wikipedia";

describe("follow links in the in-app browser", () => {
  test("a link opens the next page, Back returns to the article and then to the dashboard", async ({
    app,
    device,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const saved = await savePage(account, ARTICLE_URL);
    if (!saved.title)
      throw new Error(`${ARTICLE_URL} was saved without a title.`);
    const dashboard = new MobileDashboardPageObject(screen);
    const browser = new InAppBrowserPageObject(screen, device);
    await launchSignedIn(app, device, screen, account);
    await dashboard.openInAppBrowser(saved.title);
    await expect(browser.page(saved.title)).toBeVisible({ timeout: 60_000 });
    await expect(browser.backButton).toBeVisible({ timeout: 60_000 });

    await expect
      .poll(() => browser.wikipediaHeaderClearance())
      .toBeGreaterThanOrEqual(0);
    // The header can render before the article's text does.
    await expect(browser.pageLink(LINK_TEXT)).toBeVisible({ timeout: 30_000 });
    await browser.pageLink(LINK_TEXT).tap();

    await expect(browser.page(LINKED_PAGE)).toBeVisible({ timeout: 60_000 });
    await expect(browser.page(saved.title)).toBeHidden();
    // The chrome follows the navigation.
    await expect(browser.backButton).toBeVisible({ timeout: 60_000 });

    await expect
      .poll(() => browser.wikipediaHeaderClearance())
      .toBeGreaterThanOrEqual(0);
    await browser.backButton.tap();
    await expect(browser.page(saved.title)).toBeVisible({ timeout: 60_000 });
    await expect(browser.page(LINKED_PAGE)).toBeHidden();
    await expect
      .poll(() => browser.wikipediaHeaderClearance())
      .toBeGreaterThanOrEqual(0);

    await browser.backButton.tap();
    await expect(dashboard.visibleResultTitle(saved.title)).toBeVisible({
      timeout: 30_000,
    });
    await expect(browser.page(saved.title)).toBeHidden();
  });
});

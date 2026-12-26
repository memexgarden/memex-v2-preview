import { expect } from "e2e";
import { launchSignedIn, savePage, test } from "../fixtures.ts";
import { InAppBrowserPageObject } from "../../page-objects/mobile/in-app-browser-page-object.ts";
import { MobileDashboardPageObject } from "../../page-objects/mobile/mobile-dashboard-page-object.ts";

// Six panel changes on a long page take up to two minutes on a busy computer,
// which is the default limit.
test(
  "the in-app browser opens the requested panel after dismissing Ask",
  { timeout: 240_000 },
  async ({ app, device, screen, accounts }) => {
    const account = await accounts.create();
    const saved = await savePage(
      account,
      "https://en.wikipedia.org/wiki/Photosynthesis",
    );
    if (!saved.title)
      throw new Error("The saved article is missing its title.");
    const dashboard = new MobileDashboardPageObject(screen);
    const reader = new InAppBrowserPageObject(screen, device);
    await launchSignedIn(app, device, screen, account);
    await dashboard.openInAppBrowser(saved.title);
    await expect(reader.page(saved.title)).toBeVisible({ timeout: 60_000 });
    const panels = {
      Ask: reader.chatPanel,
      Notes: reader.noteEditor,
      Search: reader.panelSearchField,
    };
    for (const name of [
      "Ask",
      "Notes",
      "Search",
      "Ask",
      "Search",
      "Notes",
    ] as const) {
      const button = reader.panelButton(name);
      await expect(button).toBeVisible({ timeout: 30_000 });
      await button.tap();
      await expect(panels[name]).toBeVisible({ timeout: 30_000 });
      if (name !== "Ask") await expect(reader.chatPanel).toBeHidden();
      await reader.closeSidebarPanel();
      await expect(reader.page(saved.title)).toBeVisible();
      await expect(panels[name]).toBeHidden();
    }

    // More crosses from the page WebView into the separate sidebar WebView.
    const more = reader.panelButton("More");
    await expect(more).toBeVisible();
    const trigger = await more.boundingBox();
    if (!trigger) throw new Error("Missing More button frame");
    await more.tap();
    await expect(reader.moreSheet).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        async () => {
          const sheet = await reader.moreSheet.boundingBox();
          return (
            sheet != null &&
            sheet.y <= trigger.y &&
            sheet.y + sheet.height > trigger.y + trigger.height
          );
        },
        { timeout: 30_000 },
      )
      .toBe(true);
  },
);

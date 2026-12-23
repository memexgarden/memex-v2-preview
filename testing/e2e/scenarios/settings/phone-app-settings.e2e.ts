import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { PHONE_VIEWPORT } from "../../page-objects/phone-dashboard-page-object.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

test("settings in the phone app leave out what a phone cannot use", async ({
  app,
  browser,
  screen,
  accounts,
}) => {
  const { account } = await accounts.seeded("empty");
  // What the native app tells its web view before the web app starts.
  await browser.addInitScript(() => {
    Object.assign(window, {
      __memexHostEnvironment: {
        presentation: "touch",
        deviceType: "phone",
        capabilities: {
          nativeShell: true,
          nativeBrowser: false,
          nativeOAuth: false,
          nativePurchases: false,
          nativeRestorePurchases: false,
          nativeShare: false,
        },
      },
    });
  });
  await signIn(app, browser, account);
  await browser.setViewport(PHONE_VIEWPORT);
  const settings = new SettingsPageObject(app, screen);
  await new AppShellPageObject(app, screen).goto();
  await settings.openFromPhoneAccountSheet();

  await expect(settings.category("Appearance")).toBeVisible();
  await expect(settings.category("Keyboard shortcuts")).toBeHidden();

  // The highlight tooltip works on pages in the app, the sidebar does not.
  await settings.openPage("In-page UI");
  await expect(settings.section("In-page controls")).toBeVisible();
  await expect(settings.section("Blocklist")).toBeVisible();
  await expect(settings.section("Sidebar")).toBeHidden();

  await settings.openPage("Integrations");
  await expect(settings.section("X Integration")).toBeVisible();
  await expect(settings.installExtensionLink).toBeHidden();

  await settings.search("shortcut");
  await expect(settings.noSearchResults).toBeVisible();
});

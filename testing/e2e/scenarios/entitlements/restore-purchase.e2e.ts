import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { openInSilentPhoneApp } from "../../fixtures-phone-app.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

describe("restoring a purchase in the phone app", () => {
  test(
    "shows the failure and lets the user ask again when the phone app does not answer",
    // The page waits one minute for the phone app.
    { timeout: 150_000 },
    async ({ app, browser, screen, accounts, evidence }) => {
      const account = await accounts.create();
      const phoneApp = await openInSilentPhoneApp(browser);
      await signIn(app, browser, account);
      await browser.setViewport({ width: 390, height: 844 });
      const settings = new SettingsPageObject(app, screen);
      await new AppShellPageObject(app, screen).goto();
      await settings.openFromPhoneAccountSheet();
      await settings.openPage("Billing");

      await settings.restorePurchaseButton.click();

      await expect(settings.restoringPurchaseButton).toBeDisabled();
      await expect.poll(() => phoneApp.restoreRequests()).toBe(1);
      await expect(settings.restorePurchaseFailure).toBeVisible({
        timeout: 90_000,
      });
      await expect(settings.restorePurchaseButton).toBeEnabled();
      await evidence.capture("restore-failed", settings.planSection, {
        measure: {
          failure: settings.restorePurchaseFailure,
          button: settings.restorePurchaseButton,
        },
      });

      await settings.restorePurchaseButton.click();

      await expect(settings.restoringPurchaseButton).toBeDisabled();
      await expect.poll(() => phoneApp.restoreRequests()).toBe(2);
    },
  );
});

import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { failSettingsLoad } from "../../fixtures-routes.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

describe("settings that could not be loaded", () => {
  for (const width of [1280, 700]) {
    test(`have the close button where loaded settings have it at ${width} px`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      await browser.setViewport({ width, height: 800 });
      const settings = new SettingsPageObject(app, screen);
      const load = await failSettingsLoad(browser);
      await new AppShellPageObject(app, screen).goto();
      await settings.openFromAccountMenu();

      await expect(settings.alert).toContainText(
        "Could not load your settings.",
        { timeout: 30_000 },
      );
      await evidence.capture("settings-failed", settings.dialog, {
        measure: { close: settings.closeButton },
      });
      const closeOfFailedSettings = await settings.closeButton.boundingBox();
      await load.restore();
      await settings.buttonNamed("Try again").click();

      await expect(settings.searchField).toBeVisible({ timeout: 30_000 });
      expect(await settings.closeButton.boundingBox()).toEqual(
        closeOfFailedSettings,
      );
      await settings.close();
      await expect(settings.dialog).toBeHidden();
    });
  }

  test("have the close button above the alert in the short sheet at 620 px", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    await browser.setViewport({ width: 620, height: 800 });
    const settings = new SettingsPageObject(app, screen);
    await failSettingsLoad(browser);
    await new AppShellPageObject(app, screen).goto();
    await settings.openFromAccountMenu();

    await expect(settings.alert).toBeVisible({ timeout: 30_000 });
    await evidence.capture("settings-failed-sheet", settings.dialog, {
      measure: { close: settings.closeButton, alert: settings.alert },
    });
    const close = await settings.closeButton.boundingBox();
    const alert = await settings.alert.boundingBox();
    expect(close!.y + close!.height).toBeLessThanOrEqual(alert!.y);
  });
});

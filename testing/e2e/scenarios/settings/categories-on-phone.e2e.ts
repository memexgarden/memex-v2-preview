import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import { type Accounts, signIn, test } from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { PHONE_VIEWPORT } from "../../page-objects/phone-dashboard-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

async function openSettingsOnPhone({
  app,
  browser,
  screen,
  accounts,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
}) {
  const account = await accounts.create();
  await signIn(app, browser, account);
  await browser.setViewport(PHONE_VIEWPORT);
  const settings = new SettingsPageObject(app, screen);
  await new AppShellPageObject(app, screen).goto();
  await settings.openFromPhoneAccountSheet();
  return settings;
}

describe("the settings categories on a phone screen", () => {
  test("keep the open category in view", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const settings = await openSettingsOnPhone({
      app,
      browser,
      screen,
      accounts,
    });

    // A search result opens its page without a tap on the category.
    await settings.search("Delete acc");
    await settings.searchResult("Delete account Account").click();

    await expect(settings.deleteAccountButton).toBeVisible({ timeout: 30_000 });
    await evidence.capture("open-category", settings.categories, { scale: 1 });
    await expect.poll(() => settings.isCategoryInView("Account")).toBe(true);
  });

  test("do not show through the buttons that scroll them", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const settings = await openSettingsOnPhone({
      app,
      browser,
      screen,
      accounts,
    });
    await expect(settings.category("Appearance")).toBeVisible();

    await evidence.capture("category-arrow", settings.categories, { scale: 1 });
    for (const colorScheme of ["light", "dark"] as const) {
      await browser.emulateMedia({ colorScheme });
      await expect
        .poll(() => settings.isCategoryArrowSolid(browser, colorScheme))
        .toBe(true);
    }
  });
});

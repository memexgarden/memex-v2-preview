import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { serviceRows, signIn, test } from "../../fixtures.ts";
import { saveCapturedPage } from "../../fixtures-captured-pages.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SecondTabPageObject } from "../../page-objects/second-tab-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";

/** A recorded article that the account keeps in its library. */
const SAVED_ARTICLE = "https://en.wikipedia.org/wiki/Echidna";

describe("delete account", () => {
  test("deletes the account and its library, and signs the browser out", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const saved = await saveCapturedPage(account, SAVED_ARTICLE);
    // The library entry links the account to the saved page.
    expect(
      await serviceRows("user_content_entities", {
        user_id: `eq.${account.id}`,
        content_id: `eq.${saved.id}`,
      }),
    ).toHaveLength(1);
    await signIn(app, browser, account);
    const settings = new SettingsPageObject(app, screen);
    const signInPage = new SignInPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    await settings.goto();
    await settings.startAccountDeletion();

    await settings.typeDeleteConfirmation("Delete");
    await settings.confirmDeleteButton.click();

    await expect(signInPage.heading).toBeVisible({ timeout: 60_000 });
    await expect(appShell.accountMenuButton).toBeHidden();
    await browser.reload();
    await expect(signInPage.heading).toBeVisible();
    // The account, its profile and its saved page are gone.
    expect(await accounts.find(account.email)).toBeNull();
    expect(await backend.canSignIn(account)).toBe(false);
    expect(
      await serviceRows("user_profiles", { id: `eq.${account.id}` }),
    ).toHaveLength(0);
    expect(
      await serviceRows("user_content_entities", {
        user_id: `eq.${account.id}`,
      }),
    ).toHaveLength(0);
  });

  test("confirms only after the exact word Delete", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const settings = new SettingsPageObject(app, screen);
    await settings.goto();
    await settings.startAccountDeletion();

    await expect(settings.confirmDeleteButton).toBeDisabled();
    for (const text of ["delete", "Delete ", "Delet", "DELETE"]) {
      await settings.typeDeleteConfirmation(text);
      await expect(settings.confirmDeleteButton).toBeDisabled();
    }
    await settings.typeDeleteConfirmation("Delete");
    await expect(settings.confirmDeleteButton).toBeEnabled();
    expect(await accounts.find(account.email)).not.toBeNull();
  });

  test("keeps the account when the user cancels", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const settings = new SettingsPageObject(app, screen);
    const appShell = new AppShellPageObject(app, screen);
    await settings.goto();
    await settings.startAccountDeletion();
    await settings.typeDeleteConfirmation("Delete");

    await settings.cancelDeleteButton.click();

    await expect(settings.deleteAccountDialog).toBeHidden();
    await expect(settings.deleteAccountButton).toBeVisible();
    await browser.reload();
    await expect(appShell.accountMenuButton).toBeVisible();
    expect(await accounts.find(account.email)).not.toBeNull();
    expect(await backend.canSignIn(account)).toBe(true);
  });

  test("closes the dialog with Escape and keeps the account", async ({
    app,
    browser,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const settings = new SettingsPageObject(app, screen);
    await settings.goto();
    await settings.startAccountDeletion();
    await settings.typeDeleteConfirmation("Delete");

    await settings.deleteConfirmationField.press("Escape");

    await expect(settings.deleteAccountDialog).toBeHidden();
    await expect(settings.deleteAccountButton).toBeVisible();
    expect(await accounts.find(account.email)).not.toBeNull();
    expect(await backend.canSignIn(account)).toBe(true);
  });

  for (const isPhone of [false, true]) {
    test(`keeps no confirmation for the next account on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const first = await accounts.create();
      const second = await accounts.create({ name: "Second Tester" });
      await signIn(app, browser, first);
      const settings = new SettingsPageObject(app, screen);
      const secondTab = new SecondTabPageObject(app, browser, screen);
      if (isPhone) await browser.setViewport({ width: 390, height: 844 });
      await new AppShellPageObject(app, screen).goto();
      const openSettings = () =>
        isPhone
          ? settings.openFromPhoneAccountSheet()
          : settings.openFromAccountMenu();
      await openSettings();
      await settings.startAccountDeletion();
      await settings.typeDeleteConfirmation("Delete");
      await expect(settings.confirmDeleteButton).toBeEnabled();
      await evidence.capture("open-deletion-dialog", undefined, {
        layout: true,
      });

      const [settingsTab] = browser.tabs();
      await secondTab.switchAccount(second);
      await settingsTab!.activate();

      await evidence.capture("page-after-account-change", undefined, {
        layout: true,
      });
      await expect(settings.deleteAccountDialog).toBeHidden();
      // The settings close with their account, and the next one opens its own.
      await expect(settings.dialog).toBeHidden();
      await openSettings();
      await settings.startAccountDeletion();
      await expect(settings.deleteConfirmationField).toHaveValue("");
      await expect(settings.confirmDeleteButton).toBeDisabled();
      await evidence.capture("deletion-dialog-of-next-account", undefined, {
        layout: true,
      });
      await settings.cancelDeleteButton.click();
      expect(await accounts.find(first.email)).not.toBeNull();
      expect(await accounts.find(second.email)).not.toBeNull();
    });
  }
});

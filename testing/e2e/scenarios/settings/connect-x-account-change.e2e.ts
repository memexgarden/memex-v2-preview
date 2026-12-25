import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { enablePrivateBetaFeature, signIn, test } from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";

const SECTION = "X Integration";
const ACCOUNT_CHANGED =
  "Your account changed. Check which account is signed in, then try again.";
const PROFILE_READ = /\/rpc\/memex_get_page_user_profile/;
const LINK_REQUEST = /\/user\/identities\/authorize/;

describe("connecting X after another tab took another account", () => {
  for (const isPhone of [false, true]) {
    test(`asks to check the account and links X to neither account on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const other = await accounts.create({ name: "Second Tester" });
      const owner = await accounts.create();
      await enablePrivateBetaFeature(owner, "xSync");
      // `signIn` signs its account in once in each new tab. The first tab
      // forgets that session before the app starts in it, and the owner of the
      // settings signs in there. A new tab then changes the account of the
      // browser without a sign-out between the two.
      await signIn(app, browser, other);
      await app.open("/runtime-config.js");
      await browser.evaluate(() => {
        localStorage.clear();
        return true;
      });
      const appShell = new AppShellPageObject(app, screen);
      const signInPage = new SignInPageObject(app, screen);
      await appShell.goto();
      await signInPage.openEmailLogIn();
      await signInPage.signIn(owner);
      await expect(appShell.accountMenuButton).toBeVisible({ timeout: 30_000 });
      const settings = new SettingsPageObject(app, screen);
      if (isPhone) {
        await browser.setViewport({ width: 390, height: 844 });
        await appShell.goto();
        await settings.openFromPhoneAccountSheet();
      } else {
        await settings.goto();
      }
      await settings.openPage("Integrations");
      const connect = settings.buttonNamed("Connect X", SECTION);
      await expect(connect).toBeEnabled();
      const [settingsTab] = browser.tabs();
      // Until the profile of the other account arrives, the first tab still
      // shows the settings of the owner.
      let releaseProfiles = () => {};
      const profilesReleased = new Promise<void>((resolve) => {
        releaseProfiles = resolve;
      });
      let heldProfiles = 0;
      await browser.route(PROFILE_READ, async (route) => {
        heldProfiles++;
        await profilesReleased;
        await route.continue();
      });
      let linkRequests = 0;
      await browser.route(LINK_REQUEST, (route) => {
        linkRequests++;
        return route.continue();
      });
      await browser.newTab();
      await appShell.goto();
      await settingsTab!.activate();
      // One read from each tab.
      await expect.poll(() => heldProfiles).toBeGreaterThan(1);

      await connect.click();

      const message = settings.section(SECTION).getByText(ACCOUNT_CHANGED);
      await settings.xFullSyncTitle.scrollIntoView();
      await evidence.capture(
        "connect-x-after-account-change",
        settings.section(SECTION),
        { measure: { failure: message } },
      );
      await expect(message).toBeVisible();
      await expect(connect).toBeEnabled();
      expect(linkRequests).toBe(0);
      // The settings close with their account.
      releaseProfiles();
      await expect(settings.dialog).toBeHidden();
    });
  }
});

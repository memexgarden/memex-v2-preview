import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { PHONE_VIEWPORT } from "../../page-objects/phone-dashboard-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

const SECTION = "Model Choices";
// Every request from the app to the service of the linked AI accounts.
const AI_SERVICE = /\/api\/provider\//;
const ACCOUNTS_SECTION = "Your AI subscriptions and API keys";
const LOAD_FAILED = "Your model choices could not be loaded.";

describe("the model choices while the AI service is unreachable", () => {
  for (const isPhone of [false, true]) {
    test(`say what failed and load again on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      const settings = new SettingsPageObject(app, screen);
      if (isPhone) await browser.setViewport(PHONE_VIEWPORT);
      // The page can ask for the accounts while it loads.
      let refused = 0;
      await browser.route(AI_SERVICE, (route) => {
        refused++;
        return route.abort();
      });
      await new AppShellPageObject(app, screen).goto();
      if (isPhone) await settings.openFromPhoneAccountSheet();
      else await settings.openFromAccountMenu();
      await settings.openPage("AI Models");
      await expect.poll(() => refused, { timeout: 30_000 }).toBeGreaterThan(0);

      await expect(settings.section(SECTION)).toBeVisible({
        timeout: 30_000,
      });
      await settings.section(SECTION).scrollIntoView();
      await evidence.capture("model-choices-failed", undefined, {
        layout: true,
      });
      const failure = settings.alertIn(SECTION);
      await expect(failure).toContainText(LOAD_FAILED);
      await expect(settings.section(SECTION)).not.toContainText(
        "Failed to fetch",
      );
      await expect(settings.alertIn(ACCOUNTS_SECTION)).toContainText(
        "Could not load linked accounts.",
      );
      await expect(
        settings.buttonNamed(
          "Try again: load the linked accounts",
          ACCOUNTS_SECTION,
        ),
      ).toBeVisible();
      await browser.unroute(AI_SERVICE);
      await settings.buttonNamed("Try again", SECTION).click();

      await expect(failure).toBeHidden();
      await expect(settings.selectNamed("Sidebar AI chat model")).toBeVisible();
    });
  }
});

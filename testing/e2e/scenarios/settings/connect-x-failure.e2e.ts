import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  enablePrivateBetaFeature,
  signIn,
  test,
} from "../../fixtures.ts";
import { AppShellPageObject } from "../../page-objects/app-shell-page-object.ts";
import { SettingsPageObject } from "../../page-objects/settings-page-object.ts";

const SECTION = "X Integration";
// Every request from the app to its backend.
const BACKEND = /\/api\/v1\//;

async function openIntegrations({
  app,
  browser,
  screen,
  accounts,
  isPhone,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
  isPhone: boolean;
}): Promise<SettingsPageObject> {
  const account = await accounts.create();
  await enablePrivateBetaFeature(account, "xSync");
  await signIn(app, browser, account);
  const settings = new SettingsPageObject(app, screen);
  if (isPhone) {
    await browser.setViewport({ width: 390, height: 844 });
    await new AppShellPageObject(app, screen).goto();
    await settings.openFromPhoneAccountSheet();
  } else {
    await settings.goto();
  }
  await settings.openPage("Integrations");
  return settings;
}

describe("connecting X while the backend is unreachable", () => {
  for (const isPhone of [false, true]) {
    test(`shows the failure in the X sync row and offers the connection again on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const settings = await openIntegrations({
        app,
        browser,
        screen,
        accounts,
        isPhone,
      });
      const connect = settings.buttonNamed("Connect X", SECTION);
      await expect(connect).toBeEnabled();
      // The connection to the backend drops.
      let refused = 0;
      await browser.route(BACKEND, (route) => {
        refused++;
        return route.abort();
      });

      await connect.click();

      await expect.poll(() => refused).toBeGreaterThan(0);
      await expect(connect).toBeEnabled();
      await settings.xFullSyncTitle.scrollIntoView();
      await evidence.capture("connect-x-failed", settings.section(SECTION), {
        measure: { failure: settings.xSyncFailure },
      });
      await expect(settings.xSyncFailure).toBeVisible();
      await browser.unroute(BACKEND);
    });
  }
});

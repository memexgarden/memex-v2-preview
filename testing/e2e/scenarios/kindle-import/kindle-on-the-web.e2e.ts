import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  enablePrivateBetaFeature,
  signIn,
  storeKindleSyncState,
  test,
} from "../../fixtures.ts";
import { DashboardIntegrationsPageObject } from "../../page-objects/dashboard-integrations-page-object.ts";

// The importer's real error when it cannot open Amazon's Kindle sign-in tab
// (client/src/features/kindle-import/logic/kindle-import-background-logic.ts); it contains
// "login", which the app treats as "sign in to Amazon again".
const IMPORTER_LOGIN_ERROR = "Kindle login tab could not be opened";
// The app's own texts for these states.
const REAUTH_MESSAGE =
  "Kindle sync needs you to sign in to Amazon again before we can continue importing highlights.";
// The importer's own message when a highlight has no matching book
// (client/src/features/kindle-import/utils/kindle-held-highlights.ts).
const UNMATCHED_MESSAGE =
  "2 Kindle highlights have no matching book and were not saved. The next sync tries them again.";

describe("Kindle import from the web app", () => {
  test("without the extension, connecting Kindle explains that the extension is needed", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await enablePrivateBetaFeature(account, "kindleImport");
    await signIn(app, browser, account);
    const integrations = new DashboardIntegrationsPageObject(app, screen);
    await integrations.goto();

    await integrations.open();
    await integrations.connectKindle.click();

    await expect(integrations.installKindleImporterDialog).toBeVisible();
    await expect(integrations.installKindleImporterTitle).toBeVisible();
    await expect(integrations.installExtensionButton).toBeVisible();
    await integrations.closeInstallKindleImporter.click();
    await expect(integrations.installKindleImporterDialog).toBeHidden();
  });

  test("without the Kindle feature, the Integrations menu offers no Kindle entry", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await signIn(app, browser, account);
    const integrations = new DashboardIntegrationsPageObject(app, screen);
    await integrations.goto();

    await integrations.open();

    await expect(integrations.installExtensionEntry).toBeVisible();
    await expect(integrations.connectKindle).toBeHidden();
  });

  test("a Kindle sync that lost its Amazon sign-in asks the person to sign in again, and Dismiss hides it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await enablePrivateBetaFeature(account, "kindleImport");
    await storeKindleSyncState(account, {
      status: "error",
      errorMessage: IMPORTER_LOGIN_ERROR,
    });
    await signIn(app, browser, account);
    const integrations = new DashboardIntegrationsPageObject(app, screen);
    await integrations.goto();

    await integrations.open();

    await expect(integrations.kindleAttentionAlert).toBeVisible();
    await expect(
      integrations.kindleAttentionMessage(REAUTH_MESSAGE),
    ).toBeVisible();
    await expect(integrations.reconnectKindle).toBeVisible();

    await integrations.dismissKindleAlert.click();

    await expect(integrations.kindleAttentionAlert).toBeHidden();
  });

  test("a Kindle sync that left out highlights without a book says so without asking to reconnect, and Dismiss hides it", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    await enablePrivateBetaFeature(account, "kindleImport");
    await storeKindleSyncState(account, {
      status: "success",
      errorMessage: UNMATCHED_MESSAGE,
    });
    await signIn(app, browser, account);
    const integrations = new DashboardIntegrationsPageObject(app, screen);
    await integrations.goto();

    await integrations.open();

    await expect(
      integrations.kindleAttentionMessage(UNMATCHED_MESSAGE),
    ).toBeVisible();
    await expect(integrations.reconnectKindle).toBeHidden();

    await integrations.dismissKindleAlert.click();

    await expect(integrations.kindleAttentionAlert).toBeHidden();
  });
});

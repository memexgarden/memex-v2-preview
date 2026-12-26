// Workflow: share-url-from-other-app-saves-it, case "share while signed out"
// (testing/e2e/coverage-plan/mobile.md).
import { describe } from "@e2e-dev/mobile";
import { expect } from "e2e";
import { freshInstall, test } from "../fixtures.ts";
import { BrowserSharePageObject } from "../../page-objects/mobile/browser-share-page-object.ts";
import { MobileSignInPageObject } from "../../page-objects/mobile/mobile-sign-in-page-object.ts";
import { SavedScreenPageObject } from "../../page-objects/mobile/saved-screen-page-object.ts";

// A real, stable public science article, shared from the device's browser.
const ARTICLE_URL = "https://en.wikipedia.org/wiki/Golgi_apparatus";

describe("share a link while signed out", () => {
  test("the sign-in page opens at once and the link is saved after the sign-in", async ({
    app,
    device,
    screen,
    accounts,
    backend,
  }) => {
    const account = await accounts.create();
    const browser = new BrowserSharePageObject(screen, device);
    const signInPage = new MobileSignInPageObject(screen, device);
    const savedScreen = new SavedScreenPageObject(screen);
    await freshInstall(app, device);
    await expect(signInPage.continueWithEmailButton).toBeVisible({
      timeout: 60_000,
    });

    await browser.sharePage(ARTICLE_URL);

    await expect(signInPage.continueWithEmailButton).toBeVisible({
      timeout: 60_000,
    });
    expect(await backend.rows(account, "user_content_entities")).toHaveLength(
      0,
    );
    await signInPage.openEmailLogIn();
    await signInPage.signIn(account);

    await expect(savedScreen.savedHeading).toBeVisible({ timeout: 60_000 });
    await expect(savedScreen.annotatePageButton).toBeEnabled({
      timeout: 90_000,
    });
    await expect
      .poll(
        async () =>
          (await backend.rows(account, "user_content_entities")).length,
        { timeout: 90_000 },
      )
      .toBe(1);
  });
});

import { type Browser, describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  createView,
  deleteView,
  enablePrivateBetaFeature,
  signIn,
  signInMobileHost,
  test,
} from "../../fixtures.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { ShareDisplayNameGatePageObject } from "../../page-objects/share-display-name-gate-page-object.ts";
import { ViewShareDialogPageObject } from "../../page-objects/view-share-dialog-page-object.ts";

const VIEW_TITLE = "Bread reading";
// The request that reads the X account and links it to the profile.
const SYNC_FUNCTION = "**/api/v1/functions/sync-x-profile";

describe("verify the X account after another account signed in", () => {
  test("sends nothing for the next account, opens no X window and closes the form", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    // An account without a name gets the form before its first shared link.
    const owner = await accounts.create({ name: "" });
    const next = await accounts.create();
    await enablePrivateBetaFeature(owner, "sharingViews");
    const view = await createView(owner, VIEW_TITLE, { type: "library" });
    try {
      await signInMobileHost(app, browser, next);
      await keepStoredSession(browser);
      await signIn(app, browser, owner);
      const sharing = new ViewShareDialogPageObject(app, screen);
      const form = new ShareDisplayNameGatePageObject(app, screen);
      await new LibraryPageObject(app, screen).goto();
      await sharing.openShareDialog(VIEW_TITLE);
      await sharing.createLinkButton.click();
      await expect(form.dialog).toBeVisible();
      await form.openSocialLinks();
      const syncedAccounts: string[] = [];
      await browser.route(SYNC_FUNCTION, (route) => {
        const id = accountOf(route.request.headers.authorization);
        syncedAccounts.push(id === next.id ? "next account" : id);
        return route.continue();
      });

      // The page has no news of the next account yet.
      await signInKeptSession(browser);
      await form.verifyXHandleButton.click();

      await expect(form.dialog).toBeHidden({ timeout: 20_000 });
      expect(syncedAccounts).toEqual([]);
      expect(browser.tabs()).toHaveLength(1);
    } finally {
      await deleteView(owner, view.id);
    }
  });
});

const KEPT_SESSION = "e2e-kept-session";

/** Puts the stored session aside, so another account can sign in first. */
function keepStoredSession(browser: Browser): Promise<boolean> {
  return browser.evaluate((kept: string) => {
    const [key, session] = Object.entries(localStorage).find(([name]) =>
      name.startsWith("memex-auth:"),
    )!;
    localStorage.setItem(kept, JSON.stringify([key, session]));
    localStorage.removeItem(key);
    return true;
  }, KEPT_SESSION);
}

/**
 * Stores the kept session, as a sign-in in another tab does. A write of the
 * page itself sends no storage event, so the page learns of it only later.
 */
function signInKeptSession(browser: Browser): Promise<boolean> {
  return browser.evaluate((kept: string) => {
    const [key, session] = JSON.parse(localStorage.getItem(kept)!) as [
      string,
      string,
    ];
    localStorage.setItem(key, session);
    return true;
  }, KEPT_SESSION);
}

/** The account of the access token of a request. */
function accountOf(authorization = ""): string {
  const [, claims = ""] = authorization.split(".");
  const { sub } = JSON.parse(
    Buffer.from(claims, "base64url").toString("utf8"),
  ) as { sub: string };
  return sub;
}

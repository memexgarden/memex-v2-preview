import type { Locator, Screen } from "e2e";

/**
 * A real youtube.com/shorts/<id> page with the extension installed. The
 * extension adds no action-bar button here: it listens to YouTube's own Like
 * and Bookmark buttons and answers with its save notification in the in-page
 * UI.
 */
export class ExtensionYoutubeShortsPageObject {
  readonly like: Locator;
  readonly likeSignInPrompt: Locator;
  readonly rejectCookies: Locator;
  readonly savingNotification: Locator;
  readonly savedNotification: Locator;
  readonly anySaveNotification: Locator;

  constructor(screen: Screen, inPage: Locator) {
    this.like = screen
      .getByRole("button", { name: /^like this video/i })
      .first();
    this.likeSignInPrompt = screen.getByText(
      "Sign in to make your opinion count.",
      { exact: true },
    );
    this.rejectCookies = screen
      .getByRole("button", {
        name: /^Reject (all$|the use of cookies)/i,
      })
      .first();
    this.savingNotification = inPage.getByText(
      "Saving YouTube Short to Memex",
      { exact: true },
    );
    this.savedNotification = inPage.getByText("Saved YouTube Short to Memex", {
      exact: true,
    });
    this.anySaveNotification = this.savedNotification.or(
      this.savingNotification,
    );
  }

  // YouTube asks only signed-out visitors from the EU.
  async declineCookiesIfAsked(): Promise<void> {
    const shown = await this.rejectCookies
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (shown) {
      await this.rejectCookies.tap();
      await this.rejectCookies.waitFor({ state: "hidden" });
    }
  }
}

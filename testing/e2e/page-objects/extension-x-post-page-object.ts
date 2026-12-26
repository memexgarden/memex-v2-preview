import type { Locator, Screen } from "e2e";

/**
 * A real x.com post page, signed out of X, with the extension installed. The
 * extension listens to X's own action buttons and answers with its save
 * notification in the in-page UI. On a video post it also adds its video
 * button next to X's play button. Locates by role and name only; never asserts.
 */
export class ExtensionXPostPageObject {
  /**
   * X's Bookmark button on the post the page opened. Its name carries the
   * count and the state ("2 Bookmarks. Bookmark"); the opened post is the
   * first post on its own page.
   */
  readonly bookmark: Locator;
  /** The extension's save notification after a post was saved. */
  readonly savedNotification: Locator;
  /** Closes the save notification after a post was not saved. */
  readonly dismissFailedSave: Locator;
  /** The message that tells why a post was not saved. */
  readonly saveError: Locator;
  /** In `saveError`. */
  readonly chatWithSupport: Locator;
  /** The button that the extension adds to the player of a video post. */
  readonly videoActions: Locator;
  /** The extension's messages about a video button logo that did not load. */
  readonly logoError: Locator;

  constructor(screen: Screen, inPage: Locator) {
    this.bookmark = screen
      .getByRole("button", { name: /(^|\. )Bookmark$/ })
      .first();
    this.savedNotification = inPage.getByText("Saved Tweet to Memex", {
      exact: true,
    });
    this.dismissFailedSave = inPage.getByRole("button", {
      name: "Dismiss notification: Error saving Tweet",
      exact: true,
    });
    this.saveError = inPage
      .getByRole("region", "Notifications")
      .getByRole("dialog", /^Could not save content: /);
    this.chatWithSupport = this.saveError.getByRole("button", {
      name: "Chat with Support",
      exact: true,
    });
    this.videoActions = screen
      .getByRole("button", { name: "Memex video actions", exact: true })
      .first();
    this.logoError = inPage.getByText(
      "Could not load the Memex video button logo.",
      { exact: true },
    );
  }
}

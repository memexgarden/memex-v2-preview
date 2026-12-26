import type { Locator } from "e2e";

/**
 * What the extension shows on a website before its in-page UI loaded: the
 * notices about the load. The corner button is on the ribbon page object. Build
 * it on `extension.inPage(browser)`. Never asserts.
 */
export class ExtensionStandbyPageObject {
  /** The box with one of the messages below. */
  readonly notice: Locator;
  readonly loading: Locator;
  readonly loadError: Locator;
  readonly tryAgain: Locator;
  /** An update of the extension replaced the version on this page. */
  readonly outdated: Locator;
  readonly reload: Locator;
  readonly close: Locator;

  constructor(inPage: Locator) {
    this.notice = inPage.getByRole("status");
    this.loading = inPage.getByText("Loading Memex…");
    this.loadError = inPage.getByText("Memex could not load.");
    this.tryAgain = inPage.getByRole("button", "Try again");
    this.outdated = inPage.getByText(
      "Memex was updated. Reload this tab to use it.",
    );
    this.reload = inPage.getByRole("button", "Reload");
    this.close = inPage.getByRole("button", "Close");
  }
}

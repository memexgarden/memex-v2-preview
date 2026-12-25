import type { Locator, Screen } from "e2e";

/** The local page that stands for the sign-in page of a provider. */
export class ProviderPageObject {
  readonly heading: Locator;
  readonly allow: Locator;
  /** The web app shows this in the window after the provider, until it closes. */
  readonly signingIn: Locator;
  /** The same page in a tab that the browser does not let it close. */
  readonly signedInTab: Locator;

  constructor(readonly screen: Screen) {
    this.heading = screen.getByRole("heading", "Test provider");
    this.allow = screen.getByRole("link", "Allow");
    this.signingIn = screen.getByText("Signing you in to Memex…");
    this.signedInTab = screen.getByText("You can close this tab.");
  }
}

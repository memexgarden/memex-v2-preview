import type { Locator, Screen } from "e2e";

/** The local page that stands for the sign-in page of a provider. */
export class ProviderPageObject {
  readonly heading: Locator;
  readonly allow: Locator;

  constructor(readonly screen: Screen) {
    this.heading = screen.getByRole("heading", "Test provider");
    this.allow = screen.getByRole("link", "Allow");
  }
}

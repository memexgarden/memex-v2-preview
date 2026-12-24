import type { Locator, Screen } from "e2e";

/** The provider list that opens with one provider's API key field ready. */
export class ProviderKeyDialogPageObject {
  readonly #screen: Screen;
  readonly #providerLabel: string;

  constructor(screen: Screen, providerLabel: string) {
    this.#screen = screen;
    this.#providerLabel = providerLabel;
  }

  get dialog(): Locator {
    return this.#screen
      .getByRole("dialog")
      .filter({ hasText: "Connect your AI to continue" });
  }

  get keyField(): Locator {
    return this.dialog.getByRole("textbox", {
      name: `${this.#providerLabel} API key`,
      exact: true,
    });
  }

  async saveKey(apiKey: string): Promise<void> {
    await this.keyField.fill(apiKey);
    await this.dialog
      .getByRole("button", { name: "Save API key", exact: true })
      .click();
  }
}

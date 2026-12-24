import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/**
 * Settings → AI Models: linked AI accounts ("Your AI subscriptions and API
 * keys"), the "Add AI provider" dialog, model choices and the master prompt.
 */
export class SettingsAiPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#screen = screen;
  }

  /** Opens Settings from the dashboard and goes to AI Models. */
  async goto(): Promise<void> {
    await this.#app.open("/dashboard");
    await this.#screen
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await this.#screen
      .getByRole("button", { name: "AI Models", exact: true })
      .click();
  }

  /** Model choices: where Ask and Add to AI go by default. */
  get askButtonProviderSelect(): Locator {
    return this.#screen.getByRole("combobox", {
      name: "Ask button provider",
      exact: true,
    });
  }

  get askButtonOptions(): Locator {
    return this.#screen.getByRole("listbox");
  }

  askButtonOption(providerLabel: string): Locator {
    return this.askButtonOptions.getByRole("option", {
      name: providerLabel,
      exact: true,
    });
  }

  get accountsSection(): Locator {
    return this.#screen.getByRole("region", {
      name: "Your AI subscriptions and API keys",
      exact: true,
    });
  }

  get noLinkedAccountsMessage(): Locator {
    return this.accountsSection.getByRole("heading", {
      name: "No linked accounts yet.",
      exact: true,
    });
  }

  /** The row heading of a linked account, by provider label ("OpenRouter"). */
  linkedAccount(providerLabel: string): Locator {
    return this.accountsSection.getByRole("heading", {
      name: providerLabel,
      exact: true,
    });
  }

  get addNewButton(): Locator {
    return this.accountsSection.getByRole("button", {
      name: "Add new",
      exact: true,
    });
  }

  get addProviderDialog(): Locator {
    return this.#screen.getByRole("dialog", {
      name: "Add AI provider",
      exact: true,
    });
  }

  /** The "API key" button of one provider row in the Add AI provider dialog. */
  useApiKeyButton(providerLabel: string): Locator {
    return this.addProviderDialog.getByRole("button", {
      name: `Use ${providerLabel} API key`,
      exact: true,
    });
  }

  apiKeyField(providerLabel: string): Locator {
    return this.addProviderDialog.getByRole("textbox", {
      name: `${providerLabel} API key`,
      exact: true,
    });
  }

  get saveApiKeyButton(): Locator {
    return this.addProviderDialog.getByRole("button", {
      name: "Save API key",
      exact: true,
    });
  }

  get connectionError(): Locator {
    return this.addProviderDialog.getByRole("alert");
  }

  async closeAddProviderDialog(): Promise<void> {
    await this.addProviderDialog
      .getByRole("button", { name: "Close", exact: true })
      .click();
  }

  async openApiKeyForm(providerLabel: string): Promise<void> {
    await this.addNewButton.click();
    await this.useApiKeyButton(providerLabel).click();
  }

  async enterApiKey(providerLabel: string, apiKey: string): Promise<void> {
    await this.apiKeyField(providerLabel).fill(apiKey);
  }

  /** Opens the Add AI provider dialog, enters the key and saves it. */
  async connectApiKey(providerLabel: string, apiKey: string): Promise<void> {
    await this.openApiKeyForm(providerLabel);
    await this.enterApiKey(providerLabel, apiKey);
    await this.saveApiKeyButton.click();
  }
}

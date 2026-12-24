import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";
import { SettingsPageObject } from "./settings-page-object.ts";

export type AdminSectionName = "AI search" | "Backups";

/** The Admin page of the settings, which `/admin` opens. */
export class InstanceAdminPageObject {
  readonly #app: WebApp;
  readonly #settings: SettingsPageObject;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#settings = new SettingsPageObject(app, screen);
  }

  async goto(): Promise<void> {
    await this.#app.open("/admin");
    await this.open();
  }

  /** Opens the page from another page of the open settings. */
  async open(): Promise<void> {
    await this.#settings.openPage("Admin");
  }

  /** Shows another settings page, which closes the Admin page. */
  async leave(): Promise<void> {
    await this.#settings.openPage("Appearance");
  }

  /** The Highlight colors of the page that `leave` shows. */
  get destination(): Locator {
    return this.#settings.section("Highlight colors");
  }

  get heading(): Locator {
    return this.#settings
      .section("Health")
      .getByRole("heading", { name: "Health", exact: true });
  }

  get operationalStatus(): Locator {
    return this.#settings
      .section("Health")
      .getByText("Operational", { exact: true });
  }

  /** The button of a titled section, such as "Create backup" of "Backups". */
  button(section: AdminSectionName, name: string): Locator {
    return this.#settings
      .section(section)
      .getByRole("button", { name, exact: true });
  }

  get openRouterKeyField(): Locator {
    return this.#settings.section("AI search").getByLabel("OpenRouter API key");
  }

  /** The failure of the last action of a section. */
  failure(section: AdminSectionName): Locator {
    return this.#settings.section(section).getByRole("alert");
  }

  get #updates(): Locator {
    return this.#settings.section("Server updates");
  }

  get checkForUpdatesButton(): Locator {
    return this.#updates.getByRole("button", { name: "Check for updates" });
  }

  /** The result of the last check or update. The spinner has no text. */
  get updatesNotice(): Locator {
    return this.#updates.getByRole("status").filter({ hasText: /\S/ });
  }

  /** The failure of the last check or update. */
  get updatesFailure(): Locator {
    return this.#updates.getByRole("alert");
  }
}

import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";

/** The signed-in app shell: the dashboard and its account menu. */
export class AppShellPageObject {
  readonly #app: WebApp;
  readonly #screen: Screen;

  constructor(app: WebApp, screen: Screen) {
    this.#app = app;
    this.#screen = screen;
  }

  async goto(): Promise<void> {
    await this.#app.open("/");
  }

  async openAddress(address: string): Promise<void> {
    await this.#app.open(address);
  }

  /** Shows only to a signed-in user. */
  get accountMenuButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Open account menu",
      exact: true,
    });
  }

  get addContentButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Add content",
      exact: true,
    });
  }

  get searchField(): Locator {
    return this.#screen.getByRole("textbox", {
      name: "Search",
      exact: true,
    });
  }

  async openAccountMenu(): Promise<void> {
    await this.accountMenuButton.click();
  }

  async signOut(): Promise<void> {
    await this.openAccountMenu();
    await this.#screen
      .getByRole("menuitem", { name: "Log out", exact: true })
      .click();
  }

  /** An open message in the corner of the page, such as a save error. */
  notification(message: string): Locator {
    return this.#screen
      .getByRole("region", { name: "Notifications" })
      .getByRole("dialog", { name: message });
  }

  /** A row of the open account menu, such as "Settings" or "100 credits". */
  accountMenuItem(name: string): Locator {
    return this.#screen.getByRole("menuitem", { name, exact: true });
  }

  /** The popover a view of the account menu opens in, by its title, such as "Help Center". */
  accountMenuView(title: string): Locator {
    return this.#screen.getByRole("dialog").filter({ hasText: title });
  }

  /** A button inside a view of the account menu, such as "Back". */
  accountMenuViewButton(name: string): Locator {
    return this.#screen.getByRole("button", { name, exact: true });
  }
}

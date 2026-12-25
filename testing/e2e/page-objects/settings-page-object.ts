import type { Browser, WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";
import { AppShellPageObject } from "./app-shell-page-object.ts";

/** The settings pages as the category list names them. */
export type SettingsPageName =
  | "Appearance"
  | "Keyboard shortcuts"
  | "In-page UI"
  | "AI Models"
  | "MCP server"
  | "Integrations"
  | "Account"
  | "Billing"
  | "Search & activity"
  | "Beta Features"
  | "Admin";

/** The Settings dialog of the dashboard, opened from the account menu. */
export class SettingsPageObject {
  readonly #screen: Screen;
  readonly #appShell: AppShellPageObject;

  constructor(app: WebApp, screen: Screen) {
    this.#screen = screen;
    this.#appShell = new AppShellPageObject(app, screen);
  }

  /** Opens the dashboard and Settings from the account menu. */
  async goto(): Promise<void> {
    await this.#appShell.goto();
    await this.openFromAccountMenu();
  }

  async openFromAccountMenu(): Promise<void> {
    await this.#appShell.openAccountMenu();
    await this.#screen
      .getByRole("menuitem", { name: "Settings", exact: true })
      .click();
    await this.dialog.waitFor({ state: "visible" });
  }

  /**
   * On a phone: the action bar's Settings button opens the account menu as
   * a bottom sheet, and its Settings row opens Settings.
   */
  async openFromPhoneAccountSheet(): Promise<void> {
    await this.#screen
      .getByRole("navigation", { name: "Dashboard actions" })
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await this.#screen
      .getByRole("dialog", { name: "Account menu" })
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await this.dialog.waitFor({ state: "visible" });
  }

  get dialog(): Locator {
    return this.#screen.getByRole("dialog", { name: "Settings" });
  }

  get categories(): Locator {
    return this.#screen.getByRole("navigation", {
      name: "Settings sections",
    });
  }

  category(name: SettingsPageName | "General"): Locator {
    return this.categories.getByRole("button", { name, exact: true });
  }

  /** Whether the row of categories, which scrolls on a phone, shows all of one. */
  async isCategoryInView(name: SettingsPageName): Promise<boolean> {
    const row = await this.categories.boundingBox();
    const category = await this.category(name).boundingBox();
    return (
      !!row &&
      !!category &&
      category.x >= row.x &&
      category.x + category.width <= row.x + row.width
    );
  }

  /**
   * Whether the button that scrolls the categories to the right hides those
   * behind it, or null before the page has the asked theme. A button without a
   * solid color of its own needs one under it.
   */
  async isCategoryArrowSolid(
    browser: Browser,
    theme: "light" | "dark",
  ): Promise<boolean | null> {
    return browser.evaluate((theme) => {
      const isDark = document.documentElement.classList.contains("dark");
      if (isDark !== (theme === "dark")) return null;
      const arrow = Array.from(document.getElementsByTagName("button")).find(
        (button) =>
          button.getAttribute("aria-label") ===
            "Scroll settings categories right" && button.checkVisibility(),
      );
      if (!arrow) throw new Error("The categories have no arrow button.");
      const context = document.createElement("canvas").getContext("2d")!;
      return [arrow, arrow.parentElement!].some((element) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = getComputedStyle(element).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3] === 255;
      });
    }, theme);
  }

  async openPage(name: SettingsPageName): Promise<void> {
    await this.category(name).click();
  }

  /** The breadcrumb's last entry: the page on screen. */
  get currentPage(): Locator {
    return this.#screen
      .getByRole("navigation", { name: "Settings breadcrumb" })
      .getByRole("listitem")
      .last();
  }

  /** A titled section of the page on screen. */
  section(title: string): Locator {
    return this.dialog.getByRole("region", { name: title, exact: true });
  }

  /** In the notice of the X integration. */
  get installExtensionLink(): Locator {
    return this.dialog.getByRole("link", {
      name: "Install extension",
      exact: true,
    });
  }

  get searchField(): Locator {
    return this.#screen.getByRole("combobox", { name: "Search settings" });
  }

  async search(query: string): Promise<void> {
    await this.searchField.fill(query);
  }

  /** A search result, named by its setting and its page. */
  searchResult(name: string): Locator {
    return this.#screen.getByRole("option", { name });
  }

  get noSearchResults(): Locator {
    return this.#screen.getByText("No results found", { exact: true });
  }

  get closeButton(): Locator {
    return this.#screen.getByRole("button", {
      name: "Close settings",
      exact: true,
    });
  }

  async close(): Promise<void> {
    await this.closeButton.click();
  }

  /** A failure message the page on screen shows (such as a failed save). */
  get alert(): Locator {
    return this.dialog.getByRole("alert");
  }

  /** A failure message inside one titled section. */
  alertIn(section: string): Locator {
    return this.section(section).getByRole("alert");
  }

  /** A switch on the page on screen, by its accessible name. */
  switchNamed(name: string): Locator {
    return this.dialog.getByRole("switch", { name, exact: true });
  }

  /** A switch inside one titled section (when several sections reuse a name). */
  switchIn(section: string, name: string): Locator {
    return this.section(section).getByRole("switch", { name, exact: true });
  }

  /** A text field on the page on screen, by its accessible name. */
  fieldNamed(name: string): Locator {
    return this.dialog.getByRole("textbox", { name, exact: true });
  }

  /** A button on the page on screen; `within` names its section. */
  buttonNamed(name: string, within?: string): Locator {
    const scope = within ? this.section(within) : this.dialog;
    return scope.getByRole("button", { name, exact: true });
  }

  /** A number field on the page on screen, by its accessible name. */
  numberFieldNamed(name: string): Locator {
    return this.dialog.getByRole("spinbutton", { name, exact: true });
  }

  /** A drop-down on the page on screen, by its accessible name. */
  selectNamed(name: string): Locator {
    return this.dialog.getByRole("combobox", { name, exact: true });
  }

  /** An option of the open drop-down list. */
  listOption(name: string): Locator {
    return this.#screen.getByRole("option", { name, exact: true });
  }

  // Integrations

  get xSyncFailure(): Locator {
    return this.section("X Integration").getByText("Failed to fetch");
  }

  get xFullSyncTitle(): Locator {
    return this.section("X Integration").getByText("Full sync + 50% cheaper");
  }

  // Account

  get accountSection(): Locator {
    return this.section("My Account");
  }

  get deleteAccountButton(): Locator {
    return this.section("My Account").getByRole("button", {
      name: "Delete account",
      exact: true,
    });
  }

  get deleteAccountDialog(): Locator {
    return this.#screen.getByRole("alertdialog", {
      name: "Delete Account & Extension",
    });
  }

  get deleteConfirmationField(): Locator {
    return this.deleteAccountDialog.getByRole("textbox", {
      name: "Type Delete to confirm:",
    });
  }

  get confirmDeleteButton(): Locator {
    return this.deleteAccountDialog.getByRole("button", {
      name: "Delete Account",
      exact: true,
    });
  }

  get cancelDeleteButton(): Locator {
    return this.deleteAccountDialog.getByRole("button", {
      name: "Cancel",
      exact: true,
    });
  }

  async startAccountDeletion(): Promise<void> {
    await this.openPage("Account");
    await this.deleteAccountButton.click();
    await this.deleteAccountDialog.waitFor({ state: "visible" });
  }

  async typeDeleteConfirmation(text: string): Promise<void> {
    await this.deleteConfirmationField.fill(text);
  }

  // Billing

  /**
   * The Plan section: rows such as "Credits left" with their value next to
   * the heading, and the plan name.
   */
  get planSection(): Locator {
    return this.section("Plan");
  }

  get addCreditsButton(): Locator {
    return this.section("Plan").getByRole("button", {
      name: "Add credits",
      exact: true,
    });
  }

  /** Only the phone app offers it. */
  get restorePurchaseButton(): Locator {
    return this.buttonNamed("Restore purchase", "Plan");
  }

  get restoringPurchaseButton(): Locator {
    return this.buttonNamed("Restoring...", "Plan");
  }

  get restorePurchaseFailure(): Locator {
    return this.section("Plan").getByText("Restore purchase failed.", {
      exact: true,
    });
  }

  get creditPricesTable(): Locator {
    return this.section("What credits buy").getByRole("table", {
      name: "Credit prices",
    });
  }

  creditPrice(item: string): Locator {
    return this.creditPricesTable.getByRole("cell", {
      name: item,
      exact: true,
    });
  }
}

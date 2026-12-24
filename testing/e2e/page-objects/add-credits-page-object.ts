import type { WebApp } from "@e2e-dev/web";
import type { Locator, Screen } from "e2e";
import { AppShellPageObject } from "./app-shell-page-object.ts";

/** The Add Credits view of the account menu: credit packs and checkout. */
export class AddCreditsPageObject {
  readonly #screen: Screen;
  readonly #appShell: AppShellPageObject;

  constructor(app: WebApp, screen: Screen) {
    this.#screen = screen;
    this.#appShell = new AppShellPageObject(app, screen);
  }

  /** Opens the account menu and its credits row. */
  async openFromAccountMenu(creditsRow: string): Promise<void> {
    await this.#appShell.openAccountMenu();
    await this.#appShell.accountMenuItem(creditsRow).click();
    await this.title.waitFor({ state: "visible" });
  }

  /** Opens the credits row of the account sheet of a phone screen. */
  async openFromPhoneAccountSheet(creditsRow: string): Promise<void> {
    await this.#screen
      .getByRole("navigation", { name: "Dashboard actions" })
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await this.#screen
      .getByRole("dialog", { name: "Account menu" })
      .getByRole("button", { name: creditsRow, exact: true })
      .click();
    await this.title.waitFor({ state: "visible" });
  }

  get title(): Locator {
    return this.#screen.getByText("Add Credits", { exact: true });
  }

  /** A pack button, named by its credits, bonus and price, such as "1,000 credits $10". */
  pack(name: string): Locator {
    return this.#screen.getByRole("button", { name, exact: true });
  }

  get waitingForStripe(): Locator {
    return this.#screen.getByText(
      "Finish the payment in the Stripe tab. Your credits show here once it is done.",
      { exact: true },
    );
  }

  get cancelButton(): Locator {
    return this.#screen.getByRole("button", { name: "Cancel", exact: true });
  }

  get successTitle(): Locator {
    return this.#screen.getByText("Success", { exact: true });
  }

  /** The failure message above the packs. */
  get alert(): Locator {
    return this.#screen.getByRole("alert");
  }
}

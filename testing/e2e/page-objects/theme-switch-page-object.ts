import type { Locator, Screen } from "e2e";

export type ThemeChoice = "Light theme" | "Dark theme" | "System theme";

/**
 * The "Theme preference" switch: Light, Dark and System. On the auth page they
 * are buttons and the pressed one is the current choice. In the account menu
 * they are menu items and the checked one is.
 */
export class ThemeSwitchPageObject {
  readonly #screen: Screen;
  readonly #role: "button" | "menuitemradio";

  constructor(screen: Screen, place: "auth page" | "account menu") {
    this.#screen = screen;
    this.#role = place === "account menu" ? "menuitemradio" : "button";
  }

  choice(name: ThemeChoice): Locator {
    return this.#screen.getByRole(this.#role, { name, exact: true });
  }

  async choose(name: ThemeChoice): Promise<void> {
    await this.choice(name).click();
  }
}

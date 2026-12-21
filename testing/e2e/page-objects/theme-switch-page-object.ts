import type { Locator, Screen } from 'e2e'

export type ThemeChoice = 'Light theme' | 'Dark theme' | 'System theme'

/**
 * The "Theme preference" switch: Light, Dark and System buttons, the pressed
 * one is the current choice. It shows in the account menu and on the auth page.
 */
export class ThemeSwitchPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    choice(name: ThemeChoice): Locator {
        return this.#screen.getByRole('button', { name, exact: true })
    }

    async choose(name: ThemeChoice): Promise<void> {
        await this.choice(name).click()
    }
}

import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/**
 * `/migrate`: moving a Memex V1 account into Memex. Its first step signs in
 * to Memex V1 (Google or email and password). Locates by role, label and
 * text only; never asserts.
 */
export class MigratePageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(): Promise<void> {
        await this.#app.open('/migrate')
    }

    get signInToV1Heading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Sign in to Memex V1',
            exact: true,
        })
    }

    get continueWithGoogle(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Continue with Google',
            exact: true,
        })
    }

    get emailField(): Locator {
        return this.#screen.getByLabel('Email', { exact: true })
    }

    get passwordField(): Locator {
        return this.#screen.getByLabel('Password', { exact: true })
    }

    get continueButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Continue',
            exact: true,
        })
    }

    /** The step's error message, by the app's text. */
    error(text: string): Locator {
        return this.#screen.getByText(text, { exact: true })
    }
}

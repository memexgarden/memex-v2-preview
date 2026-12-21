import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The page where a signed-in person approves an MCP connector (`/auth`). */
export class ConnectorConsentPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    /** Opens the address a connector sends the browser to. */
    async open(authorizeAddress: string): Promise<void> {
        await this.#app.open(authorizeAddress)
    }

    get approveButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Authorize connector',
            exact: true,
        })
    }

    get cancelButton(): Locator {
        return this.#screen.getByRole('button', { name: 'Cancel', exact: true })
    }

    text(value: string | RegExp): Locator {
        return this.#screen.getByText(value)
    }
}

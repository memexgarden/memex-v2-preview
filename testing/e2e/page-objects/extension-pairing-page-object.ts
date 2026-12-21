import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The web page that connects the browser extension from a pairing link. */
export class ExtensionPairingPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(query: string): Promise<void> {
        await this.#app.open(`/auth/extension-pairing${query}`)
    }

    get heading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Connect browser extension',
        })
    }
}

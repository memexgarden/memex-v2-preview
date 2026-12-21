import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The self-hosted instance administration page at `/admin`. */
export class InstanceAdminPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(): Promise<void> {
        await this.#app.open('/admin')
    }

    get heading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Instance administration',
        })
    }

    get operationalStatus(): Locator {
        return this.#screen.getByText('Operational', { exact: true })
    }
}

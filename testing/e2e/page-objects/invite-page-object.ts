import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The invite route (`/invite?key=…`) that opens content shared by link. */
export class InvitePageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async open(key?: string): Promise<void> {
        await this.#app.open(
            key === undefined
                ? '/invite'
                : `/invite?key=${encodeURIComponent(key)}`,
        )
    }

    get unavailableHeading(): Locator {
        return this.#screen.getByText('Shared invite unavailable', {
            exact: true,
        })
    }

    get missingKeyMessage(): Locator {
        return this.#screen.getByText('Shared invite key is required.', {
            exact: true,
        })
    }

    /** The reason under the heading, matched by part of its text. */
    reason(text: string | RegExp): Locator {
        return this.#screen.getByText(text)
    }
}

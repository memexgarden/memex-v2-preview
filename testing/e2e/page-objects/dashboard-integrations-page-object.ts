import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/**
 * The dashboard action bar's "Integrations" menu and what it opens: the
 * Kindle entry, the "Kindle sync needs attention" alert and the "Install
 * Kindle importer" dialog. Locates by role and name only; never asserts.
 */
export class DashboardIntegrationsPageObject {
    readonly #app: WebApp
    readonly #screen: Screen

    constructor(app: WebApp, screen: Screen) {
        this.#app = app
        this.#screen = screen
    }

    async goto(): Promise<void> {
        await this.#app.open('/dashboard')
    }

    get integrationsButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Integrations',
            exact: true,
        })
    }

    async open(): Promise<void> {
        await this.integrationsButton.click()
    }

    /** "Kindle" in the menu while Kindle import is not set up yet. */
    get connectKindle(): Locator {
        return this.#screen
            .getByRole('menuitem', {
                name: 'Connect Kindle import',
                exact: true,
            })
            .or(
                this.#screen.getByRole('button', {
                    name: 'Connect Kindle import',
                    exact: true,
                }),
            )
    }

    get installKindleImporterDialog(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Install Kindle importer',
            exact: true,
        })
    }

    get installKindleImporterTitle(): Locator {
        return this.installKindleImporterDialog.getByText(
            'Install the Memex extension',
            { exact: true },
        )
    }

    /** The menu's first standing entry: the Chrome extension download. */
    get installExtensionEntry(): Locator {
        return this.#screen.getByLabel(
            'Install Memex extension from Chrome Web Store',
            { exact: true },
        )
    }

    get closeInstallKindleImporter(): Locator {
        return this.installKindleImporterDialog.getByRole('button', {
            name: 'Close',
            exact: true,
        })
    }

    get installExtensionButton(): Locator {
        return this.installKindleImporterDialog.getByRole('button', {
            name: 'Install extension',
            exact: true,
        })
    }

    /** The alert at the top of the menu when Kindle sync needs the person. */
    get kindleAttentionAlert(): Locator {
        return this.#screen
            .getByRole('status')
            .filter({ hasText: 'Kindle sync needs attention' })
    }

    /** The alert's explanation, by the app's text. */
    kindleAttentionMessage(text: string): Locator {
        return this.kindleAttentionAlert.getByText(text, { exact: true })
    }

    get reconnectKindle(): Locator {
        return this.kindleAttentionAlert.getByRole('button', {
            name: 'Reconnect',
            exact: true,
        })
    }

    get dismissKindleAlert(): Locator {
        return this.kindleAttentionAlert.getByRole('button', {
            name: 'Dismiss',
            exact: true,
        })
    }
}

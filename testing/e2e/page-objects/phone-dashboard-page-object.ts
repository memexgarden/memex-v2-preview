import type { Browser, WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The phone size the mobile app's dashboard WebView renders at. */
export const PHONE_VIEWPORT = { width: 390, height: 844 } as const

/**
 * The dashboard in its phone layout, as the mobile app's dashboard WebView
 * shows it. A desktop browser has no touch, so the page opens with
 * `?mobilePreview=1` at a phone-sized viewport, which selects the same
 * layout. Menus open as bottom sheets here; see BottomSheetPageObject.
 */
export class PhoneDashboardPageObject {
    readonly #app: WebApp
    readonly #browser: Browser
    readonly #screen: Screen

    constructor(app: WebApp, browser: Browser, screen: Screen) {
        this.#app = app
        this.#browser = browser
        this.#screen = screen
    }

    /** Opens a dashboard route (default `/dashboard`) in the phone layout. */
    async goto(route = '/dashboard'): Promise<void> {
        await this.#browser.setViewport(PHONE_VIEWPORT)
        const separator = route.includes('?') ? '&' : '?'
        await this.#app.open(`${route}${separator}mobilePreview=1`)
    }

    get searchField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Search',
            exact: true,
        })
    }

    get cards(): Locator {
        return this.#screen.getByRole('article')
    }

    /** The result card of a saved item, named by its title. */
    card(title: string): Locator {
        return this.#screen.getByRole('article', { name: title, exact: true })
    }

    /** The bottom bar button that opens the account menu. */
    get settingsButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Settings',
            exact: true,
            // A closed filters sheet keeps a hidden "Settings" button mounted.
            visible: true,
        })
    }

    async settingsCenterY(): Promise<number> {
        const box = await this.settingsButton.boundingBox()
        if (!box) throw new Error('The Settings button is not on screen.')
        return box.y + box.height / 2
    }

    get filtersButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Open filters',
            exact: true,
        })
    }

    /** The sort button, named by the current sort ("Sort by Best", ...). */
    get sortButton(): Locator {
        return this.#screen.getByRole('button', { name: /^Sort by / })
    }

    /** The card actions as a desktop menu; the phone layout must not show it. */
    cardActionsMenu(title: string): Locator {
        return this.#screen.getByRole('menu', {
            name: `Actions for ${title}`,
            exact: true,
        })
    }

    /** A toast or inline text, such as "Copied to clipboard". */
    message(text: string): Locator {
        return this.#screen.getByText(text, { exact: true })
    }

    /** A tap on a card opens its actions sheet in the phone layout. */
    async tapCard(title: string): Promise<void> {
        await this.card(title).click()
    }

    async search(query: string): Promise<void> {
        await this.searchField.fill(query)
        await this.searchField.press('Enter')
    }

    /**
     * Saved content becomes searchable after asynchronous indexing. Runs the
     * search again until the card of `title` shows, up to `timeoutMs`; the
     * caller's assertion decides whether it showed.
     */
    async searchUntilShown(
        query: string,
        title: string,
        timeoutMs = 120_000,
    ): Promise<void> {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
            await this.search(query)
            try {
                await this.card(title).waitFor({
                    state: 'visible',
                    timeout: 8_000,
                })
                return
            } catch {
                // Not indexed yet: search again.
            }
        }
    }

    async clearSearch(): Promise<void> {
        await this.searchField.fill('')
        await this.searchField.press('Enter')
    }
}

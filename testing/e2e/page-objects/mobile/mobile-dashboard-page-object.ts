import type { Locator, Screen } from 'e2e'

/** The signed-in dashboard inside the app's dashboard WebView (phone layout). */
export class MobileDashboardPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** Named by its label on iOS, by its placeholder in Android's WebView tree. */
    get searchField(): Locator {
        return this.#screen
            .getByRole('textbox', 'Search')
            .or(this.#screen.getByPlaceholder('Search'))
    }

    /** The empty library of a new account. */
    get emptyLibraryMessage(): Locator {
        return this.#screen.getByText(/^Save something/)
    }

    get settingsButton(): Locator {
        return this.#screen.getByRole('button', 'Settings')
    }

    /** A library card, found by its title. */
    resultTitle(title: string): Locator {
        return this.#screen.getByText(title)
    }

    /**
     * A library card by its title. The in-app browser's page WebView stays in
     * the tree after Back with the same document title (and iOS still calls
     * it visible), so this takes the dashboard's copy, which comes first.
     */
    visibleResultTitle(title: string): Locator {
        return this.#screen.getByText(title).first()
    }

    /** "Annotate" in a card's action sheet opens the page in the in-app browser. */
    get annotateAction(): Locator {
        return this.#screen.getByRole('button', 'Annotate')
    }

    async openInAppBrowser(title: string): Promise<void> {
        await this.resultTitle(title).tap()
        await this.annotateAction.tap()
    }
}

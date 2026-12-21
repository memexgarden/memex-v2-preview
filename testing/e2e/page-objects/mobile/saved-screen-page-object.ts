import type { Locator, Screen } from 'e2e'

/**
 * The saved screen the app shows after a link is shared into it
 * (`/mobile-saved-page/` in its own WebView): status header, note field,
 * Add tags, Annotate page, and the failed-saves list.
 */
export class SavedScreenPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    get savedHeading(): Locator {
        return this.#screen.getByText('Saved!')
    }

    get failedHeading(): Locator {
        return this.#screen.getByText('Saving failed')
    }

    get backToDashboardButton(): Locator {
        return this.#screen.getByRole('button', 'Back to dashboard')
    }

    get backToSavedPageButton(): Locator {
        return this.#screen.getByRole('button', 'Back to saved page')
    }

    get noteField(): Locator {
        return this.#screen
            .getByRole('textbox', 'Add note')
            .or(this.#screen.getByPlaceholder('Add note'))
    }

    get saveNoteButton(): Locator {
        return this.#screen.getByRole('button', 'Save note')
    }

    /** "Add tags", or "Add tags (N)" once tags are saved. */
    get addTagsButton(): Locator {
        return this.#screen.getByRole('button', /^Add tags/)
    }

    get tagSearchField(): Locator {
        return this.#screen
            .getByRole('textbox', 'Search')
            .or(this.#screen.getByPlaceholder('Search'))
            .last()
    }

    /** A tag row: a toggle (aria-pressed), which iOS reports as a switch. */
    tagRow(name: string, selected: boolean): Locator {
        const label = `${name}, ${selected ? 'selected' : 'not selected'}`
        return this.#screen
            .getByRole('switch', label)
            .or(this.#screen.getByRole('button', label))
    }

    /** A saved tag, shown as a pill under "Add tags". */
    savedTagPill(name: string): Locator {
        return this.#screen.getByRole('button', name)
    }

    get saveTagsButton(): Locator {
        return this.#screen.getByRole('button', 'Save tags')
    }

    get annotatePageButton(): Locator {
        return this.#screen.getByRole('button', 'Annotate page')
    }

    /** The header button that opens the failed-saves list ("Failed saves: N"). */
    failedSavesButton(count?: number): Locator {
        return this.#screen.getByRole(
            'button',
            count === undefined ? /^Failed saves/ : `Failed saves: ${count}`,
        )
    }

    get noFailedSavesMessage(): Locator {
        return this.#screen.getByText('No failed saves')
    }

    retrySavingButton(url: string): Locator {
        return this.#screen.getByRole('button', `Retry saving ${url}`)
    }
}

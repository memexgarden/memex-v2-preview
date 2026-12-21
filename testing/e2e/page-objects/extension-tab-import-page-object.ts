import type { Locator } from 'e2e'

/**
 * The "Import N tabs of current window?" overlay that Shift+click on the
 * ribbon's "Save Page" opens, inside the in-page UI. Build it on
 * `extension.inPage(browser)`. Locates by role and name only; never asserts.
 */
export class ExtensionTabImportPageObject {
    readonly dialog: Locator
    readonly heading: Locator
    readonly cancel: Locator

    constructor(readonly inPage: Locator) {
        this.heading = inPage.getByRole(
            'heading',
            /^Import \d+ tabs? of current window\?$/,
        )
        this.dialog = inPage
            .getByRole('dialog')
            .filter({ hasText: /Import \d+ tabs? of current window\?/ })
        this.cancel = this.dialog.getByRole('button', {
            name: 'Cancel',
            exact: true,
        })
    }

    /** The confirm button, whatever number of tabs it names. */
    get importListed(): Locator {
        return this.dialog.getByRole('button', { name: /^Import \d+ tabs?$/ })
    }

    /** A listed tab, by its page title. */
    listedTab(title: string): Locator {
        return this.dialog.getByRole('button', {
            name: `Remove ${title}`,
            exact: true,
        })
    }

    /** "Import N tabs": confirms the import of the listed tabs. */
    importTabs(count: number): Locator {
        return this.dialog.getByRole('button', {
            name: `Import ${count} ${count === 1 ? 'tab' : 'tabs'}`,
            exact: true,
        })
    }

    /** Takes one tab, by its page title, off the list (its Remove button shows on hover). */
    async removeTab(title: string): Promise<void> {
        await this.dialog.getByText(title, { exact: true }).hover()
        await this.listedTab(title).tap()
    }
}

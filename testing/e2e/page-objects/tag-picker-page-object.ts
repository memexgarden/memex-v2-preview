import type { Locator, Screen } from 'e2e'

/**
 * The tag picker popover ("Search or add tags"), opened from a result card's
 * "Tag" action, the card's tag pills or the selection bar.
 */
export class TagPickerPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    get searchField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Search or add tags',
            exact: true,
        })
    }

    get lastUsedButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Show last used tags',
            exact: true,
        })
    }

    get favouritesButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Show favourite tags',
            exact: true,
        })
    }

    /**
     * The row of an existing tag in the open picker. Its accessible name ends
     * in "Selected" while the tag is on the item.
     */
    tagRow(name: string): Locator {
        return this.#screen.getByRole('treeitem', {
            name: new RegExp(`^${escapeRegExp(name)}( Selected)?$`),
        })
    }

    /** The row of a tag that is on the item. */
    selectedTagRow(name: string): Locator {
        return this.#screen.getByRole('treeitem', {
            name: `${name} Selected`,
            exact: true,
        })
    }

    /** The row that creates a tag from the typed text. */
    createRow(name: string): Locator {
        return this.#screen.getByRole('treeitem', {
            name: `Create Tag "${name}"`,
            exact: true,
        })
    }

    /** Any row that would create a tag from the typed text. */
    get anyCreateRow(): Locator {
        return this.#screen.getByRole('treeitem', { name: /^Create Tag/ })
    }

    /** A command in a tag row's open menu, such as "Edit". */
    rowMenuItem(label: string): Locator {
        return this.#screen.getByRole('menuitem', { name: label, exact: true })
    }

    get noTagsMessage(): Locator {
        return this.#screen.getByText('No tags found', { exact: true })
    }

    tagActionsButton(name: string): Locator {
        return this.#screen.getByRole('button', {
            name: `Tag actions for "${name}"`,
            exact: true,
        })
    }

    async showLastUsed(): Promise<void> {
        await this.lastUsedButton.click()
    }

    async search(text: string): Promise<void> {
        await this.searchField.fill('')
        await this.searchField.pressSequentially(text)
    }

    /** Toggles a tag on the item the picker was opened for. */
    async toggleTag(name: string): Promise<void> {
        await this.tagRow(name).click()
    }

    /** Types a new name and confirms it with Enter. */
    async createTagByEnter(name: string): Promise<void> {
        await this.search(name)
        await this.searchField.press('Enter')
    }

    /** Closes the picker unless an action already closed it. */
    async close(): Promise<void> {
        if (await this.searchField.isVisible()) {
            await this.searchField.press('Escape')
        }
    }
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

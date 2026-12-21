import type { Locator, Screen } from 'e2e'

/**
 * The dashboard's Filters → Tags list: the user's tags with a row menu
 * (Edit, Delete, Add Rule, …), inline rename and the delete confirmation.
 */
export class TagFilterListPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    get expandButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Expand folder "Tags"',
            exact: true,
        })
    }

    /** A tag's row; its name also holds the row's button names. */
    row(name: string): Locator {
        return this.#screen.getByRole('treeitem', {
            name: new RegExp(`^${escapeRegExp(name)}( |$)`),
        })
    }

    actionsButton(name: string): Locator {
        return this.#screen.getByRole('button', {
            name: `Tag actions for "${name}"`,
            exact: true,
        })
    }

    /** Expands the list unless it already shows the tag. */
    async show(name: string): Promise<void> {
        await this.expandButton.waitFor({ state: 'visible' })
        // The list remembers whether it was expanded and renders its rows
        // shortly after the header; a click on an expanded list closes it.
        const shown = await this.row(name)
            .waitFor({ state: 'visible', timeout: 8_000 })
            .then(
                () => true,
                () => false,
            )
        if (!shown) await this.expandButton.click()
        await this.row(name).waitFor({ state: 'visible' })
    }

    async chooseAction(name: string, action: string): Promise<void> {
        await this.show(name)
        await this.row(name).hover()
        await this.actionsButton(name).click()
        await this.#screen
            .getByRole('menuitem', { name: action, exact: true })
            .click()
    }

    get nameField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Tag name',
            exact: true,
        })
    }

    get confirmRenameButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Confirm rename',
            exact: true,
        })
    }

    get cancelRenameButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Cancel rename',
            exact: true,
        })
    }

    /** The error dialog a refused rename opens, named by its message. */
    renameErrorDialog(message: string): Locator {
        return this.#screen.getByRole('dialog', {
            name: `Error renaming tag/folder: ${message}`,
            exact: true,
        })
    }

    async rename(name: string, newName: string): Promise<void> {
        await this.chooseAction(name, 'Edit')
        await this.nameField.fill(newName)
        await this.nameField.press('Enter')
    }

    get deleteConfirmation(): Locator {
        return this.#screen.getByRole('alertdialog', {
            name: 'Delete tag',
            exact: true,
        })
    }

    async confirmDelete(): Promise<void> {
        await this.deleteConfirmation
            .getByRole('button', { name: 'Delete', exact: true })
            .click()
    }

    async cancelDelete(): Promise<void> {
        await this.deleteConfirmation
            .getByRole('button', { name: 'Cancel', exact: true })
            .click()
    }
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

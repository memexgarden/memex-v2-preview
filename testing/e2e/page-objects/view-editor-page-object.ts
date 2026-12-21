import type { WebApp } from '@e2e-dev/web'
import type { Locator, Screen } from 'e2e'

/** The view editor dialog: name, rules, Create / Save / Delete. */
export class ViewEditorPageObject {
    readonly #screen: Screen

    constructor(_app: WebApp, screen: Screen) {
        this.#screen = screen
    }

    get dialog(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Details',
            exact: true,
        })
    }

    get nameField(): Locator {
        return this.dialog.getByRole('textbox', {
            name: 'View name',
            exact: true,
        })
    }

    get createButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Create', exact: true })
    }

    get saveButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Save', exact: true })
    }

    get deleteButton(): Locator {
        return this.dialog.getByRole('button', {
            name: 'Delete view',
            exact: true,
        })
    }

    get closeButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Close', exact: true })
    }

    get addConditionButton(): Locator {
        return this.dialog.getByRole('button', {
            name: 'Condition',
            exact: true,
        })
    }

    get conditionKindSelect(): Locator {
        return this.dialog
            .getByRole('combobox', { name: 'Condition', exact: true })
            .last()
    }

    get tagSelect(): Locator {
        return this.dialog
            .getByRole('combobox', { name: 'Tag', exact: true })
            .last()
    }

    get keywordField(): Locator {
        return this.dialog
            .getByRole('textbox', { name: 'Keyword', exact: true })
            .last()
    }

    get errorAlert(): Locator {
        return this.dialog.getByRole('alert')
    }

    async setName(name: string): Promise<void> {
        await this.nameField.fill(name)
    }

    /** Adds a condition of the given kind ("Tag", "Keyword", ...). */
    async addCondition(
        kind: 'Tag' | 'Keyword' | 'Content type',
    ): Promise<void> {
        await this.addConditionButton.first().click()
        await this.conditionKindSelect.click()
        await this.#screen
            .getByRole('option', { name: kind, exact: true })
            .click()
    }

    async chooseTag(name: string): Promise<void> {
        await this.tagSelect.click()
        await this.#screen.getByRole('option', { name, exact: true }).click()
    }
}

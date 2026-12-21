import type { Locator } from 'e2e'

/**
 * The "Auto-tagging rules" dialog over a website, opened from the extension
 * ribbon (Shift+click on "Add Tags"). Same component as the web app's
 * (`auto-tagging-page-object.ts`), but scoped to the extension's shadow root,
 * so build it on `extension.inPage(browser)`. Locates by role and name only;
 * never asserts.
 */
export class ExtensionAutoTaggingPageObject {
    readonly dialog: Locator
    readonly rulesListHeading: Locator
    readonly newRuleButton: Locator
    readonly addRuleHeading: Locator
    /** Opens the tag picker of the rule designer's "Select Tags". */
    readonly addTagButton: Locator
    readonly conditionSelect: Locator
    readonly keywordField: Locator
    readonly saveButton: Locator
    readonly closeButton: Locator

    constructor(readonly inPage: Locator) {
        this.dialog = inPage.getByRole('dialog', {
            name: 'Auto-tagging rules',
            exact: true,
        })
        this.rulesListHeading = inPage.getByRole('heading', {
            name: 'Auto-Tagging rules',
            exact: true,
        })
        this.newRuleButton = this.dialog.getByRole('button', {
            name: 'New',
            exact: true,
        })
        this.addRuleHeading = inPage.getByRole('heading', {
            name: 'Add Auto Tagging Rule',
            exact: true,
        })
        this.addTagButton = this.dialog.getByRole('button', {
            name: 'Add tag',
            exact: true,
        })
        this.conditionSelect = inPage.getByRole('combobox', {
            name: 'Condition',
            exact: true,
        })
        this.keywordField = inPage.getByRole('textbox', {
            name: 'Keyword',
            exact: true,
        })
        this.saveButton = this.dialog.getByRole('button', {
            name: 'Save',
            exact: true,
        })
        this.closeButton = inPage.getByRole('button', {
            name: 'Close auto-tagging',
            exact: true,
        })
    }

    async chooseCondition(label: 'Keyword' | 'AI prompt'): Promise<void> {
        await this.conditionSelect.click()
        await this.inPage
            .getByRole('option', { name: label, exact: true })
            .click()
    }

    /** A choice of the Save menu, such as "Only future saves". */
    saveMenuItem(label: string): Locator {
        return this.inPage.getByRole('menuitem', { name: label, exact: true })
    }

    /** The condition text of each listed rule that reads exactly `text`, such as "keyword:kefir". */
    ruleTexts(text: string): Locator {
        return this.dialog.getByText(text, { exact: true })
    }

    /** A tag pill of a listed rule. */
    ruleTag(tagName: string): Locator {
        return this.dialog.getByText(tagName, { exact: true })
    }
}

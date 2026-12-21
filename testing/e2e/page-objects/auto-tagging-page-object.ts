import type { Locator, Screen } from 'e2e'
import { TagFilterListPageObject } from './tag-filter-list-page-object.ts'

/**
 * The "Auto-tagging rules" dialog with its rule designer, opened from a
 * tag's "Add Rule" in the Filters → Tags list.
 */
export class AutoTaggingPageObject {
    readonly #screen: Screen

    constructor(screen: Screen) {
        this.#screen = screen
    }

    /** Opens the rule designer for a tag from the Filters → Tags list. */
    async openAddRule(tagName: string): Promise<void> {
        await new TagFilterListPageObject(this.#screen).chooseAction(
            tagName,
            'Add Rule',
        )
    }

    get dialog(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Auto-tagging rules',
            exact: true,
        })
    }

    get addRuleHeading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Add Auto Tagging Rule',
            exact: true,
        })
    }

    get conditionSelect(): Locator {
        return this.#screen.getByRole('combobox', {
            name: 'Condition',
            exact: true,
        })
    }

    async chooseCondition(label: 'Keyword' | 'AI prompt'): Promise<void> {
        await this.conditionSelect.click()
        await this.#screen
            .getByRole('option', { name: label, exact: true })
            .click()
    }

    get keywordField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'Keyword',
            exact: true,
        })
    }

    get aiPromptField(): Locator {
        return this.#screen.getByRole('textbox', {
            name: 'AI prompt',
            exact: true,
        })
    }

    get saveButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Save', exact: true })
    }

    /** A choice of the Save menu, such as "Only future saves". */
    saveMenuItem(label: string | RegExp): Locator {
        return this.#screen.getByRole('menuitem', {
            name: label,
            exact: typeof label === 'string',
        })
    }

    /** The overlay that asks for an AI subscription before an AI prompt rule. */
    get aiSubscriptionRequired(): Locator {
        return this.#screen.getByText(
            'Connect your AI subscription to use auto-tagging',
            { exact: true },
        )
    }

    get backToRulesButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Back to rules',
            exact: true,
        })
    }

    get rulesListHeading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Auto-Tagging rules',
            exact: true,
        })
    }

    /** The rule designer's title in the phone layout. */
    get addRulePhoneHeading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Add Rule',
            exact: true,
        })
    }

    /** Opens the queue of rules that run over saved items. */
    get queueButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Queue', exact: true })
    }

    get queueDialog(): Locator {
        return this.#screen.getByRole('dialog', {
            name: 'Auto-tagging queue',
            exact: true,
        })
    }

    get closeQueueButton(): Locator {
        return this.queueDialog.getByRole('button', {
            name: 'Close auto-tagging queue',
            exact: true,
        })
    }

    get newRuleButton(): Locator {
        return this.dialog.getByRole('button', { name: 'New', exact: true })
    }

    get editRuleHeading(): Locator {
        return this.#screen.getByRole('heading', {
            name: 'Edit Auto Tagging Rule',
            exact: true,
        })
    }

    /** The switch of each listed rule, in list order (newest first). */
    get ruleEnabledSwitches(): Locator {
        return this.#screen.getByRole('switch', {
            name: 'Rule enabled',
            exact: true,
        })
    }

    /** The condition text of each listed rule, such as "keyword:kefir". */
    get ruleTexts(): Locator {
        return this.dialog.getByText(/^(keyword|ai|tag|type):/)
    }

    /** The button over each listed rule card that opens it, in list order. */
    get ruleSelectButtons(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Select auto-tagging rule',
            exact: true,
        })
    }

    /** Opens the listed rule at `index` (0 = newest) for editing. */
    async selectRuleAt(index: number): Promise<void> {
        await this.ruleSelectButtons.nth(index).click()
    }

    get deleteRuleButton(): Locator {
        return this.dialog.getByRole('button', { name: 'Delete', exact: true })
    }

    async confirmDeleteRule(): Promise<void> {
        await this.#screen
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Delete', exact: true })
            .click()
    }

    async openRulesList(tagName: string): Promise<void> {
        await this.openAddRule(tagName)
        await this.backToRulesButton.click()
        await this.rulesListHeading.waitFor({ state: 'visible' })
    }

    get closeButton(): Locator {
        return this.#screen.getByRole('button', {
            name: 'Close auto-tagging',
            exact: true,
        })
    }

    /** The title of a saved item listed in the auto-tagging queue. */
    queueItem(title: string): Locator {
        return this.queueDialog.getByText(title, { exact: true })
    }

    /** The marks of the queue's items whose auto-tagging finished. */
    get queueFinishedMarks(): Locator {
        return this.queueDialog.getByRole('img', {
            name: 'Auto-tagging finished',
            exact: true,
        })
    }

    /** The marks of the queue's items whose auto-tagging failed. */
    get queueFailedMarks(): Locator {
        return this.queueDialog.getByRole('img', {
            name: 'Auto-tagging failed',
            exact: true,
        })
    }

    /**
     * Opens the Save menu and reports whether it shows `label` (such as
     * "Apply to full library Scans 2 items") within 10 s; closes the menu when
     * it does not.
     */
    async openSaveMenuShowing(label: string): Promise<boolean> {
        await this.saveButton.click()
        const shown = await this.saveMenuItem(label)
            .waitFor({ state: 'visible', timeout: 10_000 })
            .then(
                () => true,
                () => false,
            )
        if (!shown) await this.saveButton.press('Escape')
        return shown
    }

    /** The error shown at the top of the rule designer. */
    errorAlert(text: string | RegExp): Locator {
        return this.dialog.getByRole('alert').filter({ hasText: text })
    }

    /**
     * Opens the rules list of a tag that the expanded Filters → Tags list
     * already shows (`openRulesList` expects the list collapsed).
     */
    async openRulesListOfShownTag(tagName: string): Promise<void> {
        const tags = new TagFilterListPageObject(this.#screen)
        await tags.row(tagName).hover()
        await tags.actionsButton(tagName).click()
        await this.#screen
            .getByRole('menuitem', { name: 'Add Rule', exact: true })
            .click()
        await this.backToRulesButton.click()
        await this.rulesListHeading.waitFor({ state: 'visible' })
    }

    /** Adds one more tag for the rule in the designer to apply. */
    async addRuleTag(tagName: string): Promise<void> {
        await this.dialog
            .getByRole('button', { name: 'Add tag', exact: true })
            .click()
        const search = this.#screen
            .getByRole('textbox', { name: 'Search or add tags', exact: true })
            .last()
        await search.fill(tagName)
        await this.#screen
            .getByRole('treeitem', { name: tagName, exact: true })
            .last()
            .click()
        await search.press('Escape')
        await search.waitFor({ state: 'hidden' })
    }

    /** The rule in text form, such as `keyword:kefir || keyword:yogurt`. */
    get ruleExpressionField(): Locator {
        return this.dialog.getByRole('textbox', {
            name: 'Rule expression',
            exact: true,
        })
    }

    /** Every "Keyword" field of the designer, in rule order. */
    get keywordFields(): Locator {
        return this.dialog.getByRole('textbox', {
            name: 'Keyword',
            exact: true,
        })
    }

    /** Every "Condition" kind select of the designer, in rule order. */
    get conditionSelects(): Locator {
        return this.dialog.getByRole('combobox', {
            name: 'Condition',
            exact: true,
        })
    }

    /** Sets the kind of the condition at `index` (rule order). */
    async chooseConditionAt(
        index: number,
        label: 'Keyword' | 'AI prompt' | 'Content type',
    ): Promise<void> {
        await this.conditionSelects.nth(index).click()
        await this.#screen
            .getByRole('option', { name: label, exact: true })
            .click()
    }

    /** Every group's and/or select, outermost first. */
    get groupOperatorSelects(): Locator {
        return this.dialog.getByRole('combobox', {
            name: 'Group operator',
            exact: true,
        })
    }

    async chooseGroupOperatorAt(
        index: number,
        operator: 'and' | 'or',
    ): Promise<void> {
        await this.groupOperatorSelects.nth(index).click()
        await this.#screen
            .getByRole('option', { name: operator, exact: true })
            .click()
    }

    /** Every content type select of the designer, in rule order. */
    get contentTypeSelects(): Locator {
        return this.dialog.getByRole('combobox', {
            name: 'Content type',
            exact: true,
        })
    }

    /** The "Not" toggles of the keyword conditions, in rule order. */
    get negateKeywordToggles(): Locator {
        return this.dialog.getByRole('button', {
            name: 'Negate keyword condition',
            exact: true,
        })
    }

    /** The "Condition" buttons of each group's header, outermost first. */
    get addConditionButtons(): Locator {
        return this.dialog.getByRole('button', {
            name: 'Condition',
            exact: true,
        })
    }

    /** The "Group" buttons of each group's header, outermost first. */
    get addGroupButtons(): Locator {
        return this.dialog.getByRole('button', { name: 'Group', exact: true })
    }

    /** A message of the designer, such as the parse error of the text form. */
    designerMessage(text: string): Locator {
        return this.dialog.getByText(text, { exact: true })
    }

    /** The badge of each listed rule that lost its only tag. */
    get missingTagBadges(): Locator {
        return this.dialog.getByText('Missing tag', { exact: true })
    }

    /** The question before unsaved edits of a rule are thrown away. */
    get discardEditsDialog(): Locator {
        return this.#screen.getByRole('alertdialog', {
            name: 'Discard unsaved edits?',
            exact: true,
        })
    }

    get discardEditsButton(): Locator {
        return this.discardEditsDialog.getByRole('button', {
            name: 'Discard',
            exact: true,
        })
    }

    get keepEditingButton(): Locator {
        return this.discardEditsDialog.getByRole('button', {
            name: 'Cancel',
            exact: true,
        })
    }

    /**
     * Opens the rule designer for a tag that the expanded Filters → Tags list
     * already shows (`openAddRule` expects the list collapsed).
     */
    async openAddRuleOfShownTag(tagName: string): Promise<void> {
        const tags = new TagFilterListPageObject(this.#screen)
        await tags.row(tagName).hover()
        await tags.actionsButton(tagName).click()
        await this.#screen
            .getByRole('menuitem', { name: 'Add Rule', exact: true })
            .click()
    }
}

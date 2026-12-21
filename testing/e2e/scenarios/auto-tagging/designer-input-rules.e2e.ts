import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    createKeywordRule,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

interface RuleRow {
    id: string
    text_queries: string[]
    condition_expression: unknown
}

describe('incomplete rules cannot be saved', () => {
    test('Save stays off until the rule has a tag', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        await library.goto()
        const addContent = new AddContentPageObject(app, screen)

        // Add content → Auto-Tagging rule opens the designer with no tag.
        await addContent.openAutoTagging()
        await expect(rules.addRuleHeading).toBeVisible()
        await rules.chooseCondition('Keyword')
        await rules.keywordField.fill('lactobacillus')

        await expect(rules.saveButton).toBeDisabled()
        await rules.addRuleTag(tag.name)
        await expect(rules.saveButton).toBeEnabled()
        expect(await rulesOf(backend, account)).toEqual([])
    })

    test('refuses a rule with an empty keyword', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        const addContent = new AddContentPageObject(app, screen)
        await library.goto()
        await openNewRule(addContent, rules, tag.name)
        await rules.chooseCondition('Keyword')
        await expect(rules.keywordField).toHaveValue('')

        await rules.saveButton.click()
        await rules.saveMenuItem('Only future saves').click()

        await expect(
            rules.errorAlert(
                'Enter a keyword or remove the empty keyword condition.',
            ),
        ).toBeVisible()
        await expect(rules.addRuleHeading).toBeVisible()
        expect(await rulesOf(backend, account)).toEqual([])
    })

    test('refuses a rule whose text form does not parse', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        const addContent = new AddContentPageObject(app, screen)
        await library.goto()
        await openNewRule(addContent, rules, tag.name)

        await rules.ruleExpressionField.fill('keyword:lactobacillus &&')

        await expect(
            rules.designerMessage(
                'Use conditions such as keyword:word or type:web with !, &&, || and parentheses.',
            ),
        ).toBeVisible()
        await rules.saveButton.click()
        await rules.saveMenuItem('Only future saves').click()
        await expect(
            rules.errorAlert('Fix the rule text before saving.'),
        ).toBeVisible()
        await expect(rules.addRuleHeading).toBeVisible()
        expect(await rulesOf(backend, account)).toEqual([])
    })
})

describe('unsaved rule edits', () => {
    test('closing an unchanged rule does not ask', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        await createKeywordRule(account, tag.id, 'kombucha')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        const addContent = new AddContentPageObject(app, screen)
        await library.goto()
        await openRules(addContent, rules)
        await rules.selectRuleAt(0)
        await expect(rules.keywordField).toHaveValue('kombucha')

        await rules.closeButton.click()

        await expect(rules.dialog).toBeHidden()
        await expect(rules.discardEditsDialog).toBeHidden()
    })

    test('asks before closing an edited rule, keeps the edit on Cancel and drops it on Discard', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        const rule = await createKeywordRule(account, tag.id, 'kombucha')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        const addContent = new AddContentPageObject(app, screen)
        await library.goto()
        await openRules(addContent, rules)
        await rules.selectRuleAt(0)
        await rules.keywordField.fill('kefir')

        await rules.closeButton.click()

        await expect(rules.discardEditsDialog).toBeVisible()
        await rules.keepEditingButton.click()
        await expect(rules.discardEditsDialog).toBeHidden()
        await expect(rules.editRuleHeading).toBeVisible()
        await expect(rules.keywordField).toHaveValue('kefir')

        await rules.closeButton.click()
        await expect(rules.discardEditsDialog).toBeVisible()
        await rules.discardEditsButton.click()
        await expect(rules.dialog).toBeHidden()
        expect(await rulesOf(backend, account)).toEqual([
            expect.objectContaining({
                id: rule.id,
                text_queries: ['kombucha'],
            }),
        ])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await openRules(addContent, rules)
        await expect(rules.ruleTexts).toHaveText(['keyword:kombucha'])
    })
})

/**
 * Opens the rule designer from Add content → Auto-Tagging rule and picks the
 * tag. A tag's "Add Rule" (`openAddRule`) resets the designer when its load
 * ends after the first edits (memex-7oc); this entry does not.
 */
async function openNewRule(
    addContent: AddContentPageObject,
    rules: AutoTaggingPageObject,
    tagName: string,
): Promise<void> {
    await addContent.openAutoTagging()
    await expect(rules.addRuleHeading).toBeVisible()
    await rules.addRuleTag(tagName)
}

/**
 * Opens the rules list from Add content → Auto-Tagging rule. A tag's
 * "Add Rule" (`openRulesList`) can reopen the designer when its load ends
 * after "Back to rules" (memex-7oc); this entry has no such race.
 */
async function openRules(
    addContent: AddContentPageObject,
    rules: AutoTaggingPageObject,
): Promise<void> {
    await addContent.openAutoTagging()
    await expect(rules.addRuleHeading).toBeVisible()
    await rules.backToRulesButton.click()
    await expect(rules.rulesListHeading).toBeVisible()
}

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
): Promise<RuleRow[]> {
    return backend.rows<RuleRow>(account, 'user_auto_tagging_rules', {
        select: 'id,text_queries,condition_expression',
    })
}

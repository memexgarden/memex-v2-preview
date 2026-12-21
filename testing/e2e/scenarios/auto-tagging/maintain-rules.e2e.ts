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
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

interface RuleRow {
    id: string
    enabled: boolean
    text_queries: string[]
}

describe('maintain auto-tag rules', () => {
    test('switches one rule off, keeps it off after a reload, and leaves the other rule on', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        const older = await createKeywordRule(account, tag.id, 'lactobacillus')
        const newer = await createKeywordRule(account, tag.id, 'kombucha')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        await library.goto()
        await rules.openRulesList(tag.name)
        await expect(rules.ruleTexts).toHaveText([
            'keyword:kombucha',
            'keyword:lactobacillus',
        ])

        await rules.ruleEnabledSwitches.first().click()

        await expect(rules.ruleEnabledSwitches.first()).not.toBeChecked()
        await expect
            .poll(async () => enabledById(backend, account, tag.id))
            .toEqual({ [newer.id]: false, [older.id]: true })
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await rules.openRulesList(tag.name)
        await expect(rules.ruleTexts).toHaveText([
            'keyword:kombucha',
            'keyword:lactobacillus',
        ])
        await expect(rules.ruleEnabledSwitches.first()).not.toBeChecked()
        await expect(rules.ruleEnabledSwitches.last()).toBeChecked()
    })

    test('edits the keyword of a rule and keeps the same rule', async ({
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
        await library.goto()
        await rules.openRulesList(tag.name)

        await expect(rules.ruleTexts).toHaveText(['keyword:kombucha'])
        await rules.selectRuleAt(0)
        await expect(rules.editRuleHeading).toBeVisible()
        await expect(rules.keywordField).toHaveValue('kombucha')
        await rules.keywordField.fill('kefir')
        await rules.saveButton.click()
        await rules.saveMenuItem('Only future saves').click()

        await expect
            .poll(async () => rulesOf(backend, account, tag.id))
            .toEqual([
                expect.objectContaining({
                    id: rule.id,
                    text_queries: ['kefir'],
                }),
            ])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await rules.openRulesList(tag.name)
        await expect(rules.ruleTexts).toHaveText(['keyword:kefir'])
    })

    test('deletes a rule after confirmation and keeps the other rule', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Fermented foods', [])
        const kept = await createKeywordRule(account, tag.id, 'lactobacillus')
        await createKeywordRule(account, tag.id, 'kombucha')
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const appShell = new AppShellPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        await library.goto()
        await rules.openRulesList(tag.name)

        await expect(rules.ruleTexts).toHaveText([
            'keyword:kombucha',
            'keyword:lactobacillus',
        ])
        await rules.selectRuleAt(0)
        await expect(rules.keywordField).toHaveValue('kombucha')
        await rules.deleteRuleButton.click()
        await rules.confirmDeleteRule()

        await expect(rules.ruleTexts).toHaveText(['keyword:lactobacillus'])
        await expect
            .poll(async () =>
                (await rulesOf(backend, account, tag.id)).map((row) => row.id),
            )
            .toEqual([kept.id])
        await browser.reload()
        await expect(appShell.accountMenuButton).toBeEnabled()
        await rules.openRulesList(tag.name)
        await expect(rules.ruleTexts).toHaveText(['keyword:lactobacillus'])
    })
})

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
    tagId: string,
): Promise<RuleRow[]> {
    return backend.rows<RuleRow>(account, 'user_auto_tagging_rules', {
        select: 'id,enabled,text_queries',
        tag_id: `eq.${tagId}`,
    })
}

async function enabledById(
    backend: BackendProbe,
    account: TestAccount,
    tagId: string,
): Promise<Record<string, boolean>> {
    const rows = await rulesOf(backend, account, tagId)
    return Object.fromEntries(rows.map((row) => [row.id, row.enabled]))
}

import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { AppShellPageObject } from '../../page-objects/app-shell-page-object.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages, checked against the live rendered pages and their
// wikitext on 2026-12-15: "lactobacillus" occurs in Kefir (15 times) and not
// in Croissant; "viennoiserie" occurs in Croissant (13 times) and not in
// Kefir. Titles are read from what Memex fetched, never written here.
const FIRST_KEYWORD = 'lactobacillus'
const SECOND_KEYWORD = 'viennoiserie'
const CROISSANT = 'https://en.wikipedia.org/wiki/Croissant'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

interface RuleRow {
    id: string
    condition_expression: unknown
}

describe('Enter in a keyword adds an OR keyword', () => {
    test(
        'Enter adds a second keyword joined with OR; the rule reopens with both and tags a page that has only the second',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Baking', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await openNewRule(addContent, rules, tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(FIRST_KEYWORD)

            await rules.keywordField.press('Enter')

            await expect(rules.keywordFields).toHaveCount(2)
            await expect(rules.keywordFields.nth(1)).toBeFocused()
            await expect(rules.keywordFields.nth(1)).toHaveValue('')
            await expect(rules.groupOperatorSelects).toHaveText(['or'])
            await expect(rules.ruleExpressionField).toHaveValue(
                `keyword:${FIRST_KEYWORD} || keyword:""`,
            )
            await rules.keywordFields.nth(1).pressSequentially(SECOND_KEYWORD)
            await expect(rules.ruleExpressionField).toHaveValue(
                `keyword:${FIRST_KEYWORD} || keyword:${SECOND_KEYWORD}`,
            )
            // Enter only adds rows; nothing is saved before the Save menu.
            expect(await rulesOf(backend, account)).toEqual([])
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()

            await expect(rules.rulesListHeading).toBeVisible()
            await expect(rules.ruleTexts).toHaveText([
                `keyword:${FIRST_KEYWORD} || keyword:${SECOND_KEYWORD}`,
            ])
            await expect
                .poll(async () =>
                    (await rulesOf(backend, account)).map(
                        (rule) => rule.condition_expression,
                    ),
                )
                .toEqual([
                    {
                        type: 'group',
                        operator: 'OR',
                        children: [
                            { type: 'keyword', text: FIRST_KEYWORD },
                            { type: 'keyword', text: SECOND_KEYWORD },
                        ],
                    },
                ])
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([
                `keyword:${FIRST_KEYWORD} || keyword:${SECOND_KEYWORD}`,
            ])
            await rules.selectRuleAt(0)
            await expect(rules.editRuleHeading).toBeVisible()
            await expect(rules.keywordFields.nth(0)).toHaveValue(FIRST_KEYWORD)
            await expect(rules.keywordFields.nth(1)).toHaveValue(SECOND_KEYWORD)
            await expect(rules.groupOperatorSelects).toHaveText(['or'])
            await rules.backToRulesButton.click()
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            // Saving is not the action under test; the rule is.
            await addContent.importUrls(CROISSANT)
            const croissant = await waitForSaved(backend, account, CROISSANT)
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            expect(await tagIdsOf(backend, account, croissant.id)).toEqual([
                tag.id,
            ])
            await browser.reload()
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible()
        },
    )

    test('Enter in an empty keyword adds no row and saves nothing', async ({
        app,
        browser,
        screen,
        accounts,
        backend,
    }) => {
        const account = await accounts.create()
        const tag = await tagContent(account, 'Baking', [])
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const rules = new AutoTaggingPageObject(screen)
        const addContent = new AddContentPageObject(app, screen)
        await library.goto()
        await openNewRule(addContent, rules, tag.name)
        await rules.chooseCondition('Keyword')

        await rules.keywordField.press('Enter')

        await expect(rules.keywordFields).toHaveCount(1)
        await expect(rules.ruleExpressionField).toHaveValue('keyword:""')
        await rules.keywordField.fill(FIRST_KEYWORD)
        await rules.keywordField.press('Enter')
        await expect(rules.keywordFields).toHaveCount(2)
        await expect(rules.keywordFields.nth(1)).toBeFocused()

        await rules.keywordFields.nth(1).press('Enter')

        await expect(rules.keywordFields).toHaveCount(2)
        await expect(rules.ruleExpressionField).toHaveValue(
            `keyword:${FIRST_KEYWORD} || keyword:""`,
        )
        await expect(rules.addRuleHeading).toBeVisible()
        expect(await rulesOf(backend, account)).toEqual([])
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
        select: 'id,condition_expression',
    })
}

/** The account's saved entity of a link, once the save has stored it. */
async function waitForSaved(
    backend: BackendProbe,
    account: TestAccount,
    url: string,
): Promise<SavedEntity> {
    const normalized = url.replace(/^https:\/\//, '')
    let found: SavedEntity | undefined
    await expect
        .poll(
            async () => {
                const entries = await backend.rows<{ content_id: string }>(
                    account,
                    'user_content_entities',
                    { select: 'content_id' },
                )
                if (entries.length === 0) return null
                const entities = await backend.rows<SavedEntity>(
                    account,
                    'content_entities',
                    {
                        select: 'id,metadata',
                        id: `in.(${entries.map((entry) => entry.content_id).join(',')})`,
                    },
                )
                found = entities.find(
                    (entity) =>
                        entity.metadata.normalized_url === normalized &&
                        entity.metadata.title != null,
                )
                return found?.id ?? null
            },
            { timeout: 120_000 },
        )
        .not.toBeNull()
    return found!
}

async function tagIdsOf(
    backend: BackendProbe,
    account: TestAccount,
    contentId: string,
): Promise<string[]> {
    const rows = await backend.rows<{ tag_id: string }>(
        account,
        'user_content_entity_tags',
        { select: 'tag_id', content_entity_id: `eq.${contentId}` },
    )
    return rows.map((row) => row.tag_id).sort()
}

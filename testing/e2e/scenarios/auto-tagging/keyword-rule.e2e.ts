import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    savePage,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages. "lactobacillus" occurs in the Kefir, Yogurt and
// Sourdough articles and in neither Croissant nor Baguette (checked against
// the live pages on 2026-12-08).
const KEYWORD = 'lactobacillus'
const MATCHING_URL = 'https://en.wikipedia.org/wiki/Kefir'
const OTHER_URL = 'https://en.wikipedia.org/wiki/Croissant'

interface RuleRow {
    id: string
    tag_id: string
    enabled: boolean
    condition_expression: unknown
    text_queries: string[]
}

describe('keyword auto-tag rules', () => {
    test('tags a new save that contains the keyword, and not one without it', async ({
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

        await rules.openAddRule(tag.name)
        await expect(rules.addRuleHeading).toBeVisible()
        await rules.chooseCondition('Keyword')
        await rules.keywordField.fill(KEYWORD)
        await rules.saveButton.click()
        await rules.saveMenuItem('Only future saves').click()

        await expect(rules.addRuleHeading).toBeHidden()
        await expect
            .poll(async () => (await rulesOf(backend, account, tag.id)).length)
            .toBe(1)
        const [rule] = await rulesOf(backend, account, tag.id)
        expect(rule!.enabled).toBe(true)
        expect(JSON.stringify(rule)).toContain(KEYWORD)

        // New saves after the rule; saving is not the action under test.
        const matching = await savePage(account, MATCHING_URL)
        const other = await savePage(account, OTHER_URL)

        await expect
            .poll(async () => tagIdsOf(backend, account, matching.id), {
                timeout: 90_000,
            })
            .toEqual([tag.id])
        await library.goto()
        await expect(library.cardTag(matching.title!, tag.name)).toBeVisible()
        await expect(library.card(other.title!)).toBeVisible()
        await expect(library.cardTag(other.title!, tag.name)).toBeHidden()
        expect(await tagIdsOf(backend, account, other.id)).toEqual([])
    })

    test('refuses to switch a condition to an AI prompt without a connected AI subscription', async ({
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
        await rules.openAddRule(tag.name)
        await rules.chooseCondition('Keyword')
        await expect(rules.keywordField).toBeVisible()

        await rules.chooseCondition('AI prompt')

        await expect(rules.aiSubscriptionRequired).toBeVisible()
        await expect(rules.aiPromptField).toBeHidden()
        expect(await rulesOf(backend, account, tag.id)).toEqual([])
    })

    test('does not save an AI prompt rule without a connected AI subscription', async ({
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
        await rules.openAddRule(tag.name)
        // The designer starts with an AI prompt condition.
        await rules.aiPromptField.pressSequentially(
            'Articles about fermented foods',
        )
        await expect(rules.aiPromptField).toHaveValue(
            'Articles about fermented foods',
        )

        await rules.saveButton.click()
        await rules.saveMenuItem('Only future saves').click()

        await expect(rules.aiSubscriptionRequired).toBeVisible()
        await library.goto()
        expect(await rulesOf(backend, account, tag.id)).toEqual([])
    })
})

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
    tagId: string,
): Promise<RuleRow[]> {
    return backend.rows<RuleRow>(account, 'user_auto_tagging_rules', {
        select: 'id,tag_id,enabled,condition_expression,text_queries',
        tag_id: `eq.${tagId}`,
    })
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

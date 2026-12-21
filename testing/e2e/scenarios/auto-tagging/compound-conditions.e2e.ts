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
// wikitext on 2026-12-15 (whole words, any case):
// - "lactobacillus": Kefir 15, Yogurt 17, Croissant 0
// - "viennoiserie": Croissant 13, Kefir 0, Yogurt 0
// - "oxygala" (the ancient Greek soured milk): Yogurt 4 in the rendered
//   article, Kefir 0, Croissant 0
// All three are web pages. Titles are read from what Memex fetched.
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const YOGURT = 'https://en.wikipedia.org/wiki/Yogurt'
const CROISSANT = 'https://en.wikipedia.org/wiki/Croissant'
const RULE_TEXT =
    'type:web && (keyword:lactobacillus || keyword:viennoiserie) && !keyword:oxygala'
const RULE_EXPRESSION = {
    type: 'group',
    operator: 'AND',
    children: [
        { type: 'contentType', contentType: 'web' },
        {
            type: 'group',
            operator: 'OR',
            children: [
                { type: 'keyword', text: 'lactobacillus' },
                { type: 'keyword', text: 'viennoiserie' },
            ],
        },
        { type: 'not', child: { type: 'keyword', text: 'oxygala' } },
    ],
}

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

interface RuleRow {
    id: string
    enabled: boolean
    condition_expression: unknown
}

describe('rules that combine conditions', () => {
    test(
        'a rule built with and, or, not and a content type reopens unchanged and tags only the saves it describes',
        { timeout: 420_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await openNewRule(addContent, rules, tag.name)

            // type:web
            await rules.chooseConditionAt(0, 'Content type')
            await expect(rules.contentTypeSelects).toHaveText(['Web'])
            // && (lactobacillus || viennoiserie): a new group is "or" under
            // the "and" root and starts with a condition and its negation.
            await rules.addGroupButtons.first().click()
            await expect(rules.groupOperatorSelects).toHaveText(['and', 'or'])
            await rules.chooseConditionAt(1, 'Keyword')
            await rules.chooseConditionAt(2, 'Keyword')
            await rules.negateKeywordToggles.nth(1).click()
            await rules.keywordFields.nth(0).fill('lactobacillus')
            await rules.keywordFields.nth(1).fill('viennoiserie')
            // && !oxygala
            await rules.addConditionButtons.first().click()
            await rules.chooseConditionAt(3, 'Keyword')
            await rules.keywordFields.nth(2).fill('oxygala')
            await rules.negateKeywordToggles.nth(2).click()

            await expect(rules.ruleExpressionField).toHaveValue(RULE_TEXT)
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()

            await expect(rules.rulesListHeading).toBeVisible()
            await expect(rules.ruleTexts).toHaveText([RULE_TEXT])
            await expect
                .poll(async () => rulesOf(backend, account))
                .toEqual([
                    expect.objectContaining({
                        enabled: true,
                        condition_expression: RULE_EXPRESSION,
                    }),
                ])
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([RULE_TEXT])
            await rules.selectRuleAt(0)
            await expect(rules.editRuleHeading).toBeVisible()
            await expect(rules.ruleExpressionField).toHaveValue(RULE_TEXT)
            await expect(rules.groupOperatorSelects).toHaveText(['and', 'or'])
            await expect(rules.contentTypeSelects).toHaveText(['Web'])
            await expect(rules.keywordFields.nth(0)).toHaveValue(
                'lactobacillus',
            )
            await expect(rules.keywordFields.nth(1)).toHaveValue('viennoiserie')
            await expect(rules.keywordFields.nth(2)).toHaveValue('oxygala')
            for (const [index, pressed] of ['false', 'false', 'true'].entries())
                await expect(
                    rules.negateKeywordToggles.nth(index),
                ).toHaveAttribute('aria-pressed', pressed)
            await rules.closeButton.click()
            await expect(rules.dialog).toBeHidden()

            // Saving is not the action under test; the rule is. One link per
            // import (multi-link imports: memex-h8b).
            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            await addContent.importUrls(CROISSANT)
            const croissant = await waitForSaved(backend, account, CROISSANT)
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            await addContent.importUrls(YOGURT)
            const yogurt = await waitForSaved(backend, account, YOGURT)
            await waitForAutoTagging(backend, account, yogurt.id)

            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([tag.id])
            expect(await tagIdsOf(backend, account, croissant.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, yogurt.id)).toEqual([])
            await expect(addContent.card(yogurt.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(yogurt.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(addContent.card(yogurt.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(yogurt.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'a rule with a "has tag" condition reopens unchanged and tags a save that has the tag',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            // Product gap observed 2026-12-15 (namespace atdes): the
            // auto-tagging designer offers only AI prompt, Keyword and
            // Content type conditions (AUTO_TAGGING_RULE_KINDS); its text
            // form answers `tag:` with 'Unknown condition "tag". Use ai,
            // keyword, type.', although the server evaluates tag conditions (memex-x52).
            test.fail(
                true,
                'the auto-tagging rule designer offers no "has tag" condition (product gap)',
            )
            const account = await accounts.create()
            const fermented = await tagContent(account, 'Fermented foods', [])
            const drinks = await tagContent(account, 'Drinks', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const appShell = new AppShellPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await openNewRule(addContent, rules, fermented.name)
            const ruleText = `tag:${drinks.name} && keyword:lactobacillus`

            await rules.ruleExpressionField.fill(ruleText)

            await expect(
                rules.designerMessage(
                    'Unknown condition "tag". Use ai, keyword, type.',
                ),
            ).toBeHidden()
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()
            await expect(rules.rulesListHeading).toBeVisible()
            await expect(rules.ruleTexts).toHaveText([ruleText])
            await expect
                .poll(async () =>
                    (await rulesOf(backend, account)).map(
                        (rule) => rule.condition_expression,
                    ),
                )
                .toEqual([
                    {
                        type: 'group',
                        operator: 'AND',
                        children: [
                            { type: 'tag', tagId: drinks.id },
                            { type: 'keyword', text: 'lactobacillus' },
                        ],
                    },
                ])
            await browser.reload()
            await expect(appShell.accountMenuButton).toBeEnabled()
            await openRules(addContent, rules)
            await expect(rules.ruleTexts).toHaveText([ruleText])
            await rules.closeButton.click()

            await addContent.openAddUrls()
            await addContent.urlsField.fill(KEFIR)
            await addContent.pickTag(drinks.name)
            await addContent.importButton.click()
            const kefir = await waitForSaved(backend, account, KEFIR)
            await expect(
                addContent.cardTag(kefir.metadata.title!, fermented.name),
            ).toBeVisible({ timeout: 120_000 })
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual(
                [drinks.id, fermented.id].sort(),
            )
        },
    )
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
        select: 'id,enabled,condition_expression',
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

/**
 * Waits until the auto-tagging stage of the save has finished: "completed"
 * when it evaluated enabled rules, "skipped" when the account had none.
 */
async function waitForAutoTagging(
    backend: BackendProbe,
    account: TestAccount,
    contentId: string,
): Promise<void> {
    await expect
        .poll(
            async () =>
                (
                    await backend.rows<{ auto_tagging_status: string | null }>(
                        account,
                        'content_processing_requests',
                        {
                            select: 'auto_tagging_status',
                            content_entity_id: `eq.${contentId}`,
                        },
                    )
                )
                    .map((row) => row.auto_tagging_status)
                    .join(','),
            { timeout: 120_000 },
        )
        .toMatch(/^(completed|skipped)$/)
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

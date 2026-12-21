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
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages, checked against the live rendered pages and their
// wikitext on 2026-12-15: "lactobacillus" occurs in Kefir and Yogurt and not
// in Croissant; "viennoiserie" occurs in Croissant and in neither Kefir nor
// Yogurt. Titles are read from what Memex fetched, never written here.
const KEYWORD = 'lactobacillus'
const NEW_KEYWORD = 'viennoiserie'
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const YOGURT = 'https://en.wikipedia.org/wiki/Yogurt'
const CROISSANT = 'https://en.wikipedia.org/wiki/Croissant'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

interface RuleRow {
    id: string
    enabled: boolean
    text_queries: string[]
}

describe('rule changes affect new saves', () => {
    test(
        'a switched-off rule does not tag a new save, and tags the next one once switched on again',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            const rule = await createKeywordRule(account, tag.id, KEYWORD)
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()

            await rules.openRulesList(tag.name)
            await rules.ruleEnabledSwitches.first().click()
            await expect(rules.ruleEnabledSwitches.first()).not.toBeChecked()
            await expect
                .poll(async () => rulesOf(backend, account, tag.id))
                .toEqual([
                    expect.objectContaining({ id: rule.id, enabled: false }),
                ])
            await closeRules(rules)
            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await waitForAutoTagging(backend, account, kefir.id)

            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([])
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()

            await rules.openRulesListOfShownTag(tag.name)
            await rules.ruleEnabledSwitches.first().click()
            await expect(rules.ruleEnabledSwitches.first()).toBeChecked()
            await expect
                .poll(async () => rulesOf(backend, account, tag.id))
                .toEqual([
                    expect.objectContaining({ id: rule.id, enabled: true }),
                ])
            await closeRules(rules)
            await addContent.importUrls(YOGURT)
            const yogurt = await waitForSaved(backend, account, YOGURT)

            await expect(
                addContent.cardTag(yogurt.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            expect(await tagIdsOf(backend, account, yogurt.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([])
            await browser.reload()
            await expect(
                addContent.cardTag(yogurt.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'after a keyword edit, new saves follow the new keyword and not the old one',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            const rule = await createKeywordRule(account, tag.id, KEYWORD)
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()

            await rules.openRulesList(tag.name)
            await rules.selectRuleAt(0)
            await expect(rules.keywordField).toHaveValue(KEYWORD)
            await rules.keywordField.fill(NEW_KEYWORD)
            await rules.saveButton.click()
            await rules.saveMenuItem('Only future saves').click()
            await expect
                .poll(async () => rulesOf(backend, account, tag.id))
                .toEqual([
                    expect.objectContaining({
                        id: rule.id,
                        text_queries: [NEW_KEYWORD],
                    }),
                ])
            await closeRules(rules)
            await addContent.importUrls(`${KEFIR}\n${CROISSANT}`)
            const kefir = await waitForSaved(backend, account, KEFIR)
            const croissant = await waitForSaved(backend, account, CROISSANT)

            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            await waitForAutoTagging(backend, account, kefir.id)
            expect(await tagIdsOf(backend, account, croissant.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([])
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'a deleted rule no longer tags new saves',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            await createKeywordRule(account, tag.id, KEYWORD)
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()

            await rules.openRulesList(tag.name)
            await rules.selectRuleAt(0)
            await expect(rules.keywordField).toHaveValue(KEYWORD)
            await rules.deleteRuleButton.click()
            await rules.confirmDeleteRule()
            await expect(rules.ruleTexts).toHaveCount(0)
            await expect
                .poll(async () => rulesOf(backend, account, tag.id))
                .toEqual([])
            await closeRules(rules)
            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await waitForAutoTagging(backend, account, kefir.id)

            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([])
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(addContent.card(kefir.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )
})

async function closeRules(rules: AutoTaggingPageObject): Promise<void> {
    await rules.closeButton.click()
    await expect(rules.dialog).toBeHidden()
}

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

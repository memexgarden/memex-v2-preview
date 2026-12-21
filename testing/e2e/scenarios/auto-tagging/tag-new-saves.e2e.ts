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
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages. "lactobacillus" occurs in the Kefir and Yogurt articles
// and in neither Croissant nor Baguette (checked against the live rendered
// pages and their wikitext on 2026-12-15). Titles are read from what Memex
// fetched, never written here.
const KEYWORD = 'lactobacillus'
const KEFIR = 'https://en.wikipedia.org/wiki/Kefir'
const YOGURT = 'https://en.wikipedia.org/wiki/Yogurt'
const CROISSANT = 'https://en.wikipedia.org/wiki/Croissant'
const BAGUETTE = 'https://en.wikipedia.org/wiki/Baguette'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

describe('auto-tag new saves from Add content', () => {
    test(
        'tags a saved link that contains the keyword, and not one without it, without a reload',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await addKeywordRule(rules, tag.name)
            await expect
                .poll(
                    async () =>
                        (
                            await backend.rows(
                                account,
                                'user_auto_tagging_rules',
                                { tag_id: `eq.${tag.id}` },
                            )
                        ).length,
                )
                .toBe(1)

            await addContent.importUrls(KEFIR)
            const kefir = await waitForSaved(backend, account, KEFIR)
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            await addContent.importUrls(CROISSANT)
            const croissant = await waitForSaved(backend, account, CROISSANT)
            await waitForAutoTagging(backend, account, croissant.id)

            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([tag.id])
            expect(await tagIdsOf(backend, account, croissant.id)).toEqual([])
            await expect(
                addContent.card(croissant.metadata.title!),
            ).toBeVisible()
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(
                addContent.cardTag(kefir.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(
                addContent.card(croissant.metadata.title!),
            ).toBeVisible()
            await expect(
                addContent.cardTag(croissant.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'tags only the matching links of several saved at once',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await addKeywordRule(rules, tag.name)

            await addContent.importUrls(`${KEFIR}\n${BAGUETTE}\n${YOGURT}`)

            const kefir = await waitForSaved(backend, account, KEFIR)
            const yogurt = await waitForSaved(backend, account, YOGURT)
            const baguette = await waitForSaved(backend, account, BAGUETTE)
            for (const entity of [kefir, yogurt]) {
                await expect(
                    addContent.cardTag(entity.metadata.title!, tag.name),
                ).toBeVisible({ timeout: 120_000 })
            }
            await waitForAutoTagging(backend, account, baguette.id)
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([tag.id])
            expect(await tagIdsOf(backend, account, yogurt.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, baguette.id)).toEqual([])
            await expect(
                addContent.card(baguette.metadata.title!),
            ).toBeVisible()
            await expect(
                addContent.cardTag(baguette.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            for (const entity of [kefir, yogurt]) {
                await expect(
                    addContent.cardTag(entity.metadata.title!, tag.name),
                ).toBeVisible()
            }
            await expect(
                addContent.card(baguette.metadata.title!),
            ).toBeVisible()
            await expect(
                addContent.cardTag(baguette.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )
})

/** Creates the keyword rule for new saves in the rule designer. */
async function addKeywordRule(
    rules: AutoTaggingPageObject,
    tagName: string,
): Promise<void> {
    await rules.openAddRule(tagName)
    await rules.chooseCondition('Keyword')
    await rules.keywordField.fill(KEYWORD)
    await rules.saveButton.click()
    await rules.saveMenuItem('Only future saves').click()
    await expect(rules.rulesListHeading).toBeVisible()
    await rules.closeButton.click()
    await expect(rules.dialog).toBeHidden()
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

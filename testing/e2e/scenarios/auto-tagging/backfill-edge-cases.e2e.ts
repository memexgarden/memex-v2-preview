import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type BackendProbe,
    savePages,
    signIn,
    tagContent,
    type TestAccount,
    test,
} from '../../fixtures.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages. "lactobacillus" occurs in the Kefir and Yogurt articles
// and in neither the Croissant nor the Baguette article (checked against the
// live pages on 2026-12-15).
const KEYWORD = 'lactobacillus'
const KEFIR_URL = 'https://en.wikipedia.org/wiki/Kefir'
const YOGURT_URL = 'https://en.wikipedia.org/wiki/Yogurt'
const CROISSANT_URL = 'https://en.wikipedia.org/wiki/Croissant'
const BAGUETTE_URL = 'https://en.wikipedia.org/wiki/Baguette'
// The Save menu choice with the app's scan count for two saved pages.
const FULL_LIBRARY_SCANS_2 = 'Apply to full library Scans 2 items'
// The queue rows that a library backfill writes.
const BACKFILL_SOURCE = 'auto-tagging-backfill'

describe('applying a rule to the library: edge cases', () => {
    test(
        'scans every item and tags none when nothing matches',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [croissant, baguette] = await savePages(account, [
                CROISSANT_URL,
                BAGUETTE_URL,
            ])
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await rules.openAddRule(tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)
            await rules.saveButton.click()
            const fullLibrary = rules.saveMenuItem(FULL_LIBRARY_SCANS_2)
            await expect(fullLibrary).toBeEnabled({ timeout: 30_000 })

            await fullLibrary.click()

            await expect(rules.queueDialog).toBeVisible()
            await expect(rules.queueItem(croissant!.title!)).toBeVisible()
            await expect(rules.queueItem(baguette!.title!)).toBeVisible()
            await expect(rules.queueFinishedMarks).toHaveCount(2, {
                timeout: 120_000,
            })
            await expect(rules.queueFailedMarks).toHaveCount(0)
            expect((await rulesOf(backend, account, tag.id)).length).toBe(1)
            expect(
                (await backfillRowsOf(backend, account))
                    .map((row) => row.content_entity_id)
                    .sort(),
            ).toEqual([croissant!.id, baguette!.id].sort())
            expect(await tagIdsOf(backend, account, croissant!.id)).toEqual([])
            expect(await tagIdsOf(backend, account, baguette!.id)).toEqual([])

            await rules.closeQueueButton.click()
            await browser.reload()
            await expect(library.card(croissant!.title!)).toBeVisible()
            await expect(library.card(baguette!.title!)).toBeVisible()
            await expect(
                library.cardTag(croissant!.title!, tag.name),
            ).toBeHidden()
            await expect(
                library.cardTag(baguette!.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'skips an item that already has the tag and tags it only once',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir, yogurt] = await savePages(account, [
                KEFIR_URL,
                YOGURT_URL,
            ])
            const tag = await tagContent(account, 'Fermented foods', [
                kefir!.id,
            ])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await rules.openAddRule(tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)
            // The menu counts both library items; the backfill then skips
            // the one that already has the tag.
            await rules.saveButton.click()
            const fullLibrary = rules.saveMenuItem(FULL_LIBRARY_SCANS_2)
            await expect(fullLibrary).toBeEnabled({ timeout: 30_000 })

            await fullLibrary.click()

            await expect(rules.queueDialog).toBeVisible()
            await expect(rules.queueItem(yogurt!.title!)).toBeVisible()
            await expect(rules.queueItem(kefir!.title!)).toBeHidden()
            await expect(rules.queueFinishedMarks).toHaveCount(1, {
                timeout: 120_000,
            })
            expect(await backfillRowsOf(backend, account)).toEqual([
                { content_entity_id: yogurt!.id },
            ])
            expect(await tagIdsOf(backend, account, yogurt!.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, kefir!.id)).toEqual([
                tag.id,
            ])

            await rules.closeQueueButton.click()
            await browser.reload()
            await expect(library.cardTag(kefir!.title!, tag.name)).toHaveCount(
                1,
            )
            await expect(library.cardTag(yogurt!.title!, tag.name)).toHaveCount(
                1,
            )
        },
    )
})

async function rulesOf(
    backend: BackendProbe,
    account: TestAccount,
    tagId: string,
): Promise<{ id: string }[]> {
    return backend.rows(account, 'user_auto_tagging_rules', {
        select: 'id',
        tag_id: `eq.${tagId}`,
    })
}

async function backfillRowsOf(
    backend: BackendProbe,
    account: TestAccount,
): Promise<{ content_entity_id: string }[]> {
    return backend.rows(account, 'content_processing_requests', {
        select: 'content_entity_id',
        source: `eq.${BACKFILL_SOURCE}`,
    })
}

/** Every tag row of the item, so a duplicate shows as a second entry. */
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

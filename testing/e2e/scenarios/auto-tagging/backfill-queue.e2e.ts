import { type Browser, describe, type WebApp } from '@e2e-dev/web'
import { expect, type Screen } from 'e2e'
import {
    type Accounts,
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
// and not in the Croissant article (checked against the live pages on
// 2026-12-15).
const KEYWORD = 'lactobacillus'
const MATCHING_URLS = [
    'https://en.wikipedia.org/wiki/Kefir',
    'https://en.wikipedia.org/wiki/Yogurt',
]
const OTHER_URL = 'https://en.wikipedia.org/wiki/Croissant'
// The Save menu choice with the app's scan count for the three saved pages.
const FULL_LIBRARY_SCANS_3 = 'Apply to full library Scans 3 items'
// The queue rows that a library backfill writes.
const BACKFILL_SOURCE = 'auto-tagging-backfill'

interface QueueRow {
    content_entity_id: string
    overall_status: string
}

describe('the auto-tagging queue of a library backfill', () => {
    test(
        'lists every scanned library item, also those the rule does not match',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const { account, pages, rules } = await applyToLibrary({
                app,
                browser,
                screen,
                accounts,
            })
            const [kefir, yogurt, croissant] = pages

            // The keyword does not narrow the queue: the backfill decides per
            // item what it tags (only the matching ones, see the next test).
            await expect(rules.queueDialog).toBeVisible()
            await expect(rules.queueItem(kefir.title!)).toBeVisible()
            await expect(rules.queueItem(yogurt.title!)).toBeVisible()
            await expect(rules.queueItem(croissant.title!)).toBeVisible()
            expect(
                (await queueRowsOf(backend, account)).map(
                    (row) => row.content_entity_id,
                ),
            ).toEqual([kefir.id, yogurt.id, croissant.id].sort())
        },
    )

    test(
        'finishes every queued item and tags only the matching ones',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const { account, pages, rules, library, tag } =
                await applyToLibrary({ app, browser, screen, accounts })
            const [kefir, yogurt, croissant] = pages

            await expect(rules.queueDialog).toBeVisible()
            await expect(rules.queueItem(kefir.title!)).toBeVisible()
            await expect(rules.queueItem(yogurt.title!)).toBeVisible()
            // Every queued row finishes; the open queue refreshes itself.
            await expect
                .poll(
                    async () =>
                        (await queueRowsOf(backend, account)).every(
                            (row) => row.overall_status === 'completed',
                        ),
                    { timeout: 120_000, interval: 3_000 },
                )
                .toBe(true)
            const queued = await queueRowsOf(backend, account)
            expect(queued.map((row) => row.content_entity_id)).toEqual(
                expect.arrayContaining([kefir.id, yogurt.id]),
            )
            await expect(rules.queueFinishedMarks).toHaveCount(queued.length, {
                timeout: 30_000,
            })
            await expect(rules.queueFailedMarks).toHaveCount(0)
            expect(await tagIdsOf(backend, account, kefir.id)).toEqual([tag.id])
            expect(await tagIdsOf(backend, account, yogurt.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, croissant.id)).toEqual([])

            await rules.closeQueueButton.click()
            await browser.reload()
            await expect(library.cardTag(kefir.title!, tag.name)).toBeVisible()
            await expect(library.cardTag(yogurt.title!, tag.name)).toBeVisible()
            await expect(library.card(croissant.title!)).toBeVisible()
            await expect(
                library.cardTag(croissant.title!, tag.name),
            ).toBeHidden()

            // The queue still shows the finished run after a reload.
            await rules.openRulesList(tag.name)
            await rules.queueButton.click()
            await expect(rules.queueItem(kefir.title!)).toBeVisible()
            await expect(rules.queueItem(yogurt.title!)).toBeVisible()
            await expect(rules.queueFinishedMarks).toHaveCount(queued.length)
        },
    )
})

/**
 * Saves the pages, then adds the keyword rule in the designer and applies it
 * to the full library once the Save menu counts the three saved items.
 */
async function applyToLibrary({
    app,
    browser,
    screen,
    accounts,
}: {
    app: WebApp
    browser: Browser
    screen: Screen
    accounts: Accounts
}) {
    const account = await accounts.create()
    const [kefir, yogurt, croissant] = await savePages(account, [
        ...MATCHING_URLS,
        OTHER_URL,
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
    const fullLibrary = rules.saveMenuItem(FULL_LIBRARY_SCANS_3)
    await expect(fullLibrary).toBeEnabled({ timeout: 30_000 })
    await fullLibrary.click()
    return {
        account,
        pages: [kefir!, yogurt!, croissant!] as const,
        rules,
        library,
        tag,
    }
}

function byContentId(a: QueueRow, b: QueueRow): number {
    return a.content_entity_id.localeCompare(b.content_entity_id)
}

async function queueRowsOf(
    backend: BackendProbe,
    account: TestAccount,
): Promise<QueueRow[]> {
    const rows = await backend.rows<QueueRow>(
        account,
        'content_processing_requests',
        {
            select: 'content_entity_id,overall_status',
            source: `eq.${BACKFILL_SOURCE}`,
        },
    )
    return rows.sort(byContentId)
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

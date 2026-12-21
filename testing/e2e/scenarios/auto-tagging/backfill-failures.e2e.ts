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
// (checked against the live pages on 2026-12-15).
const KEYWORD = 'lactobacillus'
const MATCHING_URLS = [
    'https://en.wikipedia.org/wiki/Kefir',
    'https://en.wikipedia.org/wiki/Yogurt',
]
// The backend functions the Save menu calls to count the library items and
// to queue them.
const COUNT_FUNCTION = '**/api/v1/functions/get-auto-tagging-backfill-estimate'
const ENQUEUE_FUNCTION = '**/api/v1/functions/enqueue-auto-tagging-backfill'
// The app's texts for the dropped connections, copied from an observed run
// (2026-12-15).
const COUNT_ERROR =
    'Could not count the library items: [CloudFunctionsService] get-auto-tagging-backfill-estimate could not reach Memex. Check your internet connection and try again.'
const ENQUEUE_ERROR =
    'Saved the rule, but could not apply it to your library: [CloudFunctionsService] enqueue-auto-tagging-backfill could not reach Memex. Check your internet connection and try again.'
// The Save menu choice with the app's scan count for the two saved pages.
const FULL_LIBRARY_SCANS_2 = 'Apply to full library Scans 2 items'
// The queue rows that a library backfill writes.
const BACKFILL_SOURCE = 'auto-tagging-backfill'

describe('applying a rule to the library when the connection fails', () => {
    test(
        'shows the failed count and still saves the rule for future saves',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir, yogurt] = await savePages(account, MATCHING_URLS)
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await rules.openAddRule(tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)
            // The connection to the count function drops.
            await browser.route(COUNT_FUNCTION, (route) => route.abort())

            await rules.saveButton.click()

            await expect(rules.errorAlert(COUNT_ERROR)).toHaveText(COUNT_ERROR)
            await expect(
                rules.saveMenuItem('Apply to full library'),
            ).toBeDisabled()
            await rules.saveMenuItem('Only future saves').click()

            await expect(rules.addRuleHeading).toBeHidden()
            await expect
                .poll(
                    async () =>
                        (await rulesOf(backend, account, tag.id)).length,
                )
                .toBe(1)
            expect(await backfillRowsOf(backend, account)).toEqual([])
            expect(await tagIdsOf(backend, account, kefir!.id)).toEqual([])
            expect(await tagIdsOf(backend, account, yogurt!.id)).toEqual([])
            await browser.unroute(COUNT_FUNCTION)

            await browser.reload()
            await expect(library.card(kefir!.title!)).toBeVisible()
            await expect(library.cardTag(kefir!.title!, tag.name)).toBeHidden()
            await expect(library.cardTag(yogurt!.title!, tag.name)).toBeHidden()
            await rules.openRulesList(tag.name)
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
        },
    )

    test(
        'shows the failed queueing and keeps the saved rule',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const [kefir, yogurt] = await savePages(account, MATCHING_URLS)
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
            // The connection to the queueing function drops.
            await browser.route(ENQUEUE_FUNCTION, (route) => route.abort())

            await fullLibrary.click()

            await expect(rules.errorAlert(ENQUEUE_ERROR)).toHaveText(
                ENQUEUE_ERROR,
            )
            await expect(rules.queueDialog).toBeHidden()
            await expect
                .poll(
                    async () =>
                        (await rulesOf(backend, account, tag.id)).length,
                )
                .toBe(1)
            expect(await backfillRowsOf(backend, account)).toEqual([])
            expect(await tagIdsOf(backend, account, kefir!.id)).toEqual([])
            expect(await tagIdsOf(backend, account, yogurt!.id)).toEqual([])
            await browser.unroute(ENQUEUE_FUNCTION)

            await browser.reload()
            await expect(library.card(kefir!.title!)).toBeVisible()
            await expect(library.cardTag(kefir!.title!, tag.name)).toBeHidden()
            await expect(library.cardTag(yogurt!.title!, tag.name)).toBeHidden()
            await rules.openRulesList(tag.name)
            await expect(rules.ruleTexts).toHaveText([`keyword:${KEYWORD}`])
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

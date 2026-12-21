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

// Real public pages. "lactobacillus" occurs in both the Kefir and the Yogurt
// article (checked against the live pages on 2026-12-15).
const KEYWORD = 'lactobacillus'
const EXISTING_URL = 'https://en.wikipedia.org/wiki/Kefir'
const LATER_URL = 'https://en.wikipedia.org/wiki/Yogurt'
// The queue rows that a library backfill writes.
const BACKFILL_SOURCE = 'auto-tagging-backfill'

describe('a rule saved for future saves only', () => {
    test(
        'leaves the matching items already in the library untagged',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const existing = await savePage(account, EXISTING_URL)
            const tag = await tagContent(account, 'Fermented foods', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            // Wait until the existing save's own auto-tagging stage is done,
            // so that it cannot run the new rule on that item later.
            await expect
                .poll(
                    () => autoTaggingStatusOf(backend, account, existing.id),
                    {
                        timeout: 180_000,
                        interval: 3_000,
                    },
                )
                .toMatch(/^(completed|skipped)$/)
            await library.goto()
            await rules.openAddRule(tag.name)
            await rules.chooseCondition('Keyword')
            await rules.keywordField.fill(KEYWORD)
            await rules.saveButton.click()

            await rules.saveMenuItem('Only future saves').click()

            await expect(rules.addRuleHeading).toBeHidden()
            await expect(rules.queueDialog).toBeHidden()
            await expect
                .poll(
                    async () =>
                        (await rulesOf(backend, account, tag.id)).length,
                )
                .toBe(1)
            // A save after the rule; saving is not the action under test. Its
            // tag shows that the rule runs, so the existing item's missing tag
            // is not a rule that has not run yet.
            const later = await savePage(account, LATER_URL)
            await expect
                .poll(async () => tagIdsOf(backend, account, later.id), {
                    timeout: 120_000,
                    interval: 3_000,
                })
                .toEqual([tag.id])
            expect(await tagIdsOf(backend, account, existing.id)).toEqual([])
            expect(await backfillRowsOf(backend, account)).toEqual([])

            await browser.reload()
            await expect(library.cardTag(later.title!, tag.name)).toBeVisible()
            await expect(library.card(existing.title!)).toBeVisible()
            await expect(
                library.cardTag(existing.title!, tag.name),
            ).toBeHidden()
        },
    )
})

/** The auto-tagging stage status of the item's own save. */
async function autoTaggingStatusOf(
    backend: BackendProbe,
    account: TestAccount,
    contentId: string,
): Promise<string> {
    const rows = await backend.rows<{ auto_tagging_status: string | null }>(
        account,
        'content_processing_requests',
        {
            select: 'auto_tagging_status',
            content_entity_id: `eq.${contentId}`,
        },
    )
    return rows.map((row) => row.auto_tagging_status).join(',')
}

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

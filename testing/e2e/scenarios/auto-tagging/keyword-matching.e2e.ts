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

// Real public pages, checked on 2026-12-15 against the live rendered text and
// the raw HTML:
// - "laminated dough" stands next to each other in the Croissant article; the
//   Brioche article has "laminated" (in "non-laminated subgroup") and "dough",
//   but never "laminated" followed by "dough".
// - "art" occurs in the Kefir article only inside longer words ("parts",
//   "starter", "articles"), never as a word of its own.
// - "href" occurs in the Croissant article's raw HTML markup and "wiki" in its
//   URL, never in its visible text.
// Titles are read from what Memex fetched, never written here.
const PHRASE = 'laminated dough'
const PHRASE_ADJACENT = 'https://en.wikipedia.org/wiki/Croissant'
const PHRASE_APART = 'https://en.wikipedia.org/wiki/Brioche'
const SHORT_WORD = 'art'
const SHORT_WORD_INSIDE_LONGER = 'https://en.wikipedia.org/wiki/Kefir'
const MARKUP_WORD = 'href'
const URL_WORD = 'wiki'

interface SavedEntity {
    id: string
    metadata: { title?: string; normalized_url?: string }
}

describe('keyword rules match whole words in exact order', () => {
    test(
        'a keyword of several words tags a page with them next to each other, not one with them apart',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Laminated pastry', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await addKeywordRule(rules, tag.name, PHRASE)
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

            await addContent.importUrls(PHRASE_ADJACENT)
            const adjacent = await waitForSaved(
                backend,
                account,
                PHRASE_ADJACENT,
            )
            await expect(
                addContent.cardTag(adjacent.metadata.title!, tag.name),
            ).toBeVisible({ timeout: 120_000 })
            await addContent.importUrls(PHRASE_APART)
            const apart = await waitForSaved(backend, account, PHRASE_APART)
            await waitForAutoTagging(backend, account, apart.id)

            expect(await tagIdsOf(backend, account, adjacent.id)).toEqual([
                tag.id,
            ])
            expect(await tagIdsOf(backend, account, apart.id)).toEqual([])
            await expect(addContent.card(apart.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(apart.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(
                addContent.cardTag(adjacent.metadata.title!, tag.name),
            ).toBeVisible()
            await expect(addContent.card(apart.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(apart.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'a short word does not tag a page that has it only inside longer words',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const tag = await tagContent(account, 'Art', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await addKeywordRule(rules, tag.name, SHORT_WORD)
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

            await addContent.importUrls(SHORT_WORD_INSIDE_LONGER)
            const page = await waitForSaved(
                backend,
                account,
                SHORT_WORD_INSIDE_LONGER,
            )
            await waitForAutoTagging(backend, account, page.id)

            expect(await tagIdsOf(backend, account, page.id)).toEqual([])
            await expect(addContent.card(page.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(page.metadata.title!, tag.name),
            ).toBeHidden()
            await browser.reload()
            await expect(addContent.card(page.metadata.title!)).toBeVisible()
            await expect(
                addContent.cardTag(page.metadata.title!, tag.name),
            ).toBeHidden()
        },
    )

    test(
        'a keyword from HTML markup or the URL does not tag a page while a visible-text keyword still does',
        { timeout: 300_000 },
        async ({ app, browser, screen, accounts, backend }) => {
            const account = await accounts.create()
            const markupTag = await tagContent(account, 'Markup only', [])
            const urlTag = await tagContent(account, 'Url only', [])
            const visibleTag = await tagContent(account, 'Visible pastry', [])
            await signIn(app, browser, account)
            const library = new LibraryPageObject(app, screen)
            const addContent = new AddContentPageObject(app, screen)
            const rules = new AutoTaggingPageObject(screen)
            await library.goto()
            await addKeywordRule(rules, markupTag.name, MARKUP_WORD)
            await addKeywordRule(rules, urlTag.name, URL_WORD, true)
            await addKeywordRule(rules, visibleTag.name, PHRASE, true)
            await expect
                .poll(
                    async () =>
                        (
                            await backend.rows(
                                account,
                                'user_auto_tagging_rules',
                                {},
                            )
                        ).length,
                )
                .toBe(3)

            await addContent.importUrls(PHRASE_ADJACENT)
            const page = await waitForSaved(backend, account, PHRASE_ADJACENT)
            await waitForAutoTagging(backend, account, page.id)

            const title = page.metadata.title!
            await expect(
                addContent.cardTag(title, visibleTag.name),
            ).toBeVisible({ timeout: 120_000 })
            await expect(addContent.cardTag(title, markupTag.name)).toBeHidden()
            await expect(addContent.cardTag(title, urlTag.name)).toBeHidden()
            expect(await tagIdsOf(backend, account, page.id)).toEqual([
                visibleTag.id,
            ])

            await browser.reload()
            await expect(
                addContent.cardTag(title, visibleTag.name),
            ).toBeVisible()
            await expect(addContent.cardTag(title, markupTag.name)).toBeHidden()
            await expect(addContent.cardTag(title, urlTag.name)).toBeHidden()
        },
    )
})

/** Creates the keyword rule for new saves in the rule designer. */
async function addKeywordRule(
    rules: AutoTaggingPageObject,
    tagName: string,
    keyword: string,
    tagListExpanded = false,
): Promise<void> {
    if (tagListExpanded) {
        await rules.openAddRuleOfShownTag(tagName)
    } else {
        await rules.openAddRule(tagName)
    }
    await rules.chooseCondition('Keyword')
    await rules.keywordField.fill(keyword)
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
 * Waits until the auto-tagging stage of the save has evaluated the account's
 * rules, so a missing tag is the rule's answer and not a stage still to run.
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
        .toBe('completed')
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

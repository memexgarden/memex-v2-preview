import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { savePages, serviceRows, signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. Live embeddings through
// the namespace's OpenRouter key. Relevance is not deterministic, so the
// scenario asserts only that the target page appears for a paraphrase.
// These URLs are used by no other scenario: content is shared per URL, and a
// page whose first indexing failed is not indexed again.
const TARGET = 'https://en.wikipedia.org/wiki/Coral_reef'
const DISTRACTOR = 'https://en.wikipedia.org/wiki/Volcano'
const QUERY = 'underwater ecosystems built by colonies of tiny sea creatures'

describe('AI search', () => {
    test('finds a page by meaning once it is embedded, and keeps AI mode after a reload', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const [target] = await savePages(account, [DISTRACTOR, TARGET]).then(
            (pages) => [pages[1]!],
        )
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(target!.title!)).toBeVisible()
        // AI search needs the page's embeddings: wait until every chunk of
        // the saved page has left the pending state without failing.
        await expect
            .poll(
                async () => {
                    const chunks = await serviceRows<{
                        embedding_status: string | null
                    }>('content_search_chunks', {
                        content_entity_id: `eq.${target!.id}`,
                        select: 'embedding_status',
                    })
                    if (chunks.length === 0) return 'no chunks yet'
                    const states = new Set(
                        chunks.map((c) => c.embedding_status ?? 'null'),
                    )
                    return [...states].sort().join(',')
                },
                { timeout: 120_000, interval: 2_000 },
            )
            .toMatch(/^(?!.*(?:pending|failed|no chunks)).+$/)

        await library.chooseSearchMode('Use AI search')
        await library.searchUntilShown(QUERY, target!.title!)

        await expect(library.card(target!.title!)).toBeVisible()
        await expect(library.searchModeSelect).toHaveText(/AI/)
        await browser.reload()
        await expect(library.searchModeSelect).toHaveText(/AI/)
        await expect(library.searchField).toHaveValue(QUERY)
        // The restored AI search runs again after the reload.
        await expect(library.card(target!.title!)).toBeVisible({
            timeout: 45_000,
        })
    })
})

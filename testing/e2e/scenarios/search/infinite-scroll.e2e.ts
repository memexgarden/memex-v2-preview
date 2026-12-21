import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Sixteen real public Wikipedia biology articles: one more than a page of
// results (15). Titles come from the live save.
const PAGES = [
    'Photosynthesis',
    'Tardigrade',
    'Mitochondrion',
    'Chlorophyll',
    'Ribosome',
    'Enzyme',
    'Bacteria',
    'Virus',
    'Fungus',
    'Algae',
    'Lichen',
    'Moss',
    'Fern',
    'Pollination',
    'Seed',
    'Root',
].map((article) => `https://en.wikipedia.org/wiki/${article}`)

describe('infinite scroll', () => {
    test('loads the item past the first page at the end of the list, without duplicates', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, pages: saved } = await accounts.seeded(
            'librarySixteen',
        )
        const titles = saved.map((page) => page.title!)
        expect(new Set(titles).size).toBe(PAGES.length)
        // Saved first, so listed last (newest first).
        const oldest = titles[0]!
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(titles[titles.length - 1]!)).toBeVisible()
        await expect(library.cards).toHaveCount(15)
        await expect(library.card(oldest)).toBeHidden()

        await library.scrollToEndOfResults()

        await expect(library.card(oldest)).toBeVisible()
        await expect(library.endOfResults).toBeVisible()
        // The list is virtualized, so cards far above may unmount; none may
        // show twice.
        for (const title of titles) {
            expect(await library.card(title).count()).toBeLessThanOrEqual(1)
        }

        await library.scrollToStartOfResults()

        await expect(library.card(titles[titles.length - 1]!)).toBeVisible()
    })
})

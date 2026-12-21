import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test, type Accounts } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages. The search words below were checked against the text
// Memex indexed from these live pages on 2026-12-08: "tardigrade" and
// "cryptobiosis" occur only in the Tardigrade article, "chlorophyll" only in
// the Photosynthesis article (and not in its title).
const PHOTOSYNTHESIS = 'https://en.wikipedia.org/wiki/Photosynthesis'
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'

async function librarySetup(accounts: Accounts) {
    const seeded = await accounts.seeded('library')
    return {
        account: seeded.account,
        photosynthesis: seeded.page(PHOTOSYNTHESIS).title!,
        tardigrade: seeded.page(TARDIGRADE).title!,
    }
}

describe('keyword search', () => {
    test('finds a page by a word in its title, and only that page', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ...titles } = await librarySetup(accounts)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(titles.photosynthesis)).toBeVisible()

        await library.searchUntilShown('tardigrade', titles.tardigrade)

        await expect(library.card(titles.tardigrade)).toBeVisible()
        await expect(library.card(titles.photosynthesis)).toBeHidden()
    })

    test('finds a page by a word that occurs only in its body', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ...titles } = await librarySetup(accounts)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()

        await library.searchUntilShown('chlorophyll', titles.photosynthesis)

        await expect(library.card(titles.photosynthesis)).toBeVisible()
        await expect(library.card(titles.tardigrade)).toBeHidden()
    })

    test('ignores spaces around the query', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ...titles } = await librarySetup(accounts)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await library.searchUntilShown('cryptobiosis', titles.tardigrade)

        await library.search('   cryptobiosis   ')

        await expect(library.card(titles.tardigrade)).toBeVisible()
        await expect(library.card(titles.photosynthesis)).toBeHidden()
    })

    test('says so when nothing matches, and clearing the query lists the library again', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const { account, ...titles } = await librarySetup(accounts)
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        // Wait until the library is indexed, so "no match" is not "not yet".
        await library.searchUntilShown('tardigrade', titles.tardigrade)

        // A word that is in neither page.
        await library.search('xylophonist')

        await expect(library.noResultsMessage).toBeVisible()
        await expect(library.noResultsHint).toBeVisible()
        await expect(library.cards).toHaveCount(0)

        await library.clearSearch()

        await expect(library.card(titles.tardigrade)).toBeVisible()
        await expect(library.card(titles.photosynthesis)).toBeVisible()
        await expect(library.noResultsMessage).toBeHidden()
    })
})

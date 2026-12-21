import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. "cryptobiosis" occurs
// only in the Tardigrade article's indexed text.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
]
const ASK_URL = /\/dashboard\/ask(?:[?#].*)?$/
const SEARCH_URL = /\/dashboard(?:\/search)?(?:[?#].*)?$/

describe('switch between Search and Ask', () => {
    test('opens Ask by its link, and Back returns to Search with its query and results', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const [photosynthesis, tardigrade] = PAGES.map((url) =>
            seeded.page(url),
        )
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await library.searchUntilShown('cryptobiosis', tardigrade!.title!)

        await library.openAddress('/dashboard/ask')

        await expect(browser).toHaveURL(ASK_URL)
        await expect(library.askMessageField).toBeVisible()

        await browser.back()

        await expect(browser).toHaveURL(SEARCH_URL)
        await expect(library.searchField).toHaveValue('cryptobiosis')
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(library.card(photosynthesis!.title!)).toBeHidden()

        await browser.forward()

        await expect(browser).toHaveURL(ASK_URL)
        await expect(library.askMessageField).toBeVisible()
    })

    test('asks to connect an AI first when Ask is chosen without one, and stays on Search', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const page = seeded.page(PAGES[0]!)
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()
        await expect(library.card(page!.title!)).toBeVisible()

        await library.chooseSearchMode('Ask AI')

        await expect(library.askConnectorGate).toBeVisible()
        await expect(browser).toHaveURL(SEARCH_URL)
        await expect(library.askMessageField).toBeHidden()
    })
})

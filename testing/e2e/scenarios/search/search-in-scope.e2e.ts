import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. "cryptobiosis" occurs
// only in the Tardigrade article's indexed text, "chlorophyll" only in the
// Photosynthesis article's.
const OWN_PAGE = 'https://en.wikipedia.org/wiki/Photosynthesis'
const OTHER_USERS_PAGE = 'https://en.wikipedia.org/wiki/Tardigrade'

describe('search stays in my library', () => {
    test("never lists or finds another user's saved page", async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const me = await accounts.seeded('singlePhoto')
        const someoneElse = await accounts.seeded('otherReader')
        const own = me.page(OWN_PAGE)
        const theirs = someoneElse.page(OTHER_USERS_PAGE)
        await signIn(app, browser, me.account)
        const library = new LibraryPageObject(app, screen)
        await library.goto()

        await expect(library.card(own!.title!)).toBeVisible()
        await expect(library.endOfResults).toBeVisible()
        await expect(library.cards).toHaveCount(1)
        // My own page is searchable, so the index is ready for this account.
        await library.searchUntilShown('chlorophyll', own!.title!)
        await expect(library.card(own!.title!)).toBeVisible()

        await library.search('cryptobiosis')

        await expect(library.noResultsMessage).toBeVisible()
        await expect(library.card(theirs!.title!)).toBeHidden()
    })
})

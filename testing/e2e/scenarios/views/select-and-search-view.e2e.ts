import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. The search words were
// checked against the indexed text of these pages: "chlorophyll" occurs only
// in Photosynthesis, "cryptobiosis" only in Tardigrade, "teapot" in neither
// Wikipedia article.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/418',
]

describe('select a view and search in it', () => {
    test('lists only the view content, searches inside it, and Clear filters returns to the library', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('libraryTagged')
        const [photosynthesis, tardigrade, teapot] = PAGES.map((url) =>
            seeded.page(url),
        )
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        await library.goto()
        // The library is indexed once a word finds its page.
        await library.searchUntilShown('cryptobiosis', tardigrade!.title!)
        await library.clearSearch()
        await expect(library.card(teapot!.title!)).toBeVisible()

        await sidebar.selectView('Science reading')

        await expect(sidebar.viewRow('Science reading')).toHaveAttribute(
            'aria-selected',
            'true',
        )
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(library.card(teapot!.title!)).toBeHidden()

        await library.search('chlorophyll')
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeHidden()
        await expect(library.card(teapot!.title!)).toBeHidden()

        // A word only the page outside the view has.
        await library.search('teapot')
        await expect(library.noResultsMessage).toBeVisible()
        await expect(library.card(teapot!.title!)).toBeHidden()

        await library.clearFiltersButton.click()
        await library.clearSearch()
        await expect(library.card(teapot!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(sidebar.viewRow('Science reading')).not.toHaveAttribute(
            'aria-selected',
            'true',
        )
    })
})

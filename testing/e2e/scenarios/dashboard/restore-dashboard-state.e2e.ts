import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. "cryptobiosis" occurs
// only in the Tardigrade article's indexed text. Tag names are user input.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/418',
]

describe('restore the dashboard', () => {
    test('keeps the layout, tag filter and query after a reload, and Clear filters stays cleared', async ({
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
        await library.searchUntilShown('cryptobiosis', tardigrade!.title!)
        await library.clearSearch()
        await expect(library.card(teapot!.title!)).toBeVisible()

        await library.layoutButton('Grid').click()
        await sidebar.expandFilter('Tags')
        await sidebar.tagRow('Biology').click()
        await library.search('cryptobiosis')
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(library.card(photosynthesis!.title!)).toBeHidden()

        await browser.reload()

        await expect(library.searchField).toHaveValue('cryptobiosis')
        await expect(library.layoutButton('List')).toBeVisible()
        await sidebar.expandFilter('Tags')
        await expect(sidebar.tagRow('Biology')).toHaveAttribute(
            'aria-selected',
            'true',
        )
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await expect(library.card(photosynthesis!.title!)).toBeHidden()
        await expect(library.card(teapot!.title!)).toBeHidden()

        await library.clearFiltersButton.click()
        await library.clearSearch()
        await browser.reload()

        await expect(library.searchField).toHaveValue('')
        await expect(library.card(teapot!.title!)).toBeVisible()
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await sidebar.expandFilter('Tags')
        await expect(sidebar.tagRow('Biology')).not.toHaveAttribute(
            'aria-selected',
            'true',
        )
    })
})

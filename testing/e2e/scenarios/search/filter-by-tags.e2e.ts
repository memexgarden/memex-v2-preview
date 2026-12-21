import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages; titles come from the live save. Tag names are user input.
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status/418',
]

describe('filter by tags', () => {
    test('one tag lists only its pages, and Clear filters lists all again', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('libraryTagged')
        const [a, b, c] = PAGES.map((url) => seeded.page(url))
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        await library.goto()
        await expect(library.card(c!.title!)).toBeVisible()

        await sidebar.expandFilter('Tags')
        await sidebar.tagRow('Biology').click()

        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeVisible()
        await expect(library.card(c!.title!)).toBeHidden()

        await library.clearFiltersButton.click()

        await expect(library.card(c!.title!)).toBeVisible()
        await expect(library.card(a!.title!)).toBeVisible()
    })

    test('two tags match by the chosen mode: any, not all, not any, all', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('libraryTagged')
        // Photosynthesis: Biology. Tardigrade: Biology and Animals. MDN: none.
        const [a, b, c] = PAGES.map((url) => seeded.page(url))
        await signIn(app, browser, seeded.account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        await library.goto()
        await expect(library.card(c!.title!)).toBeVisible()
        await sidebar.expandFilter('Tags')
        await sidebar.tagRow('Biology').click()
        await sidebar.tagRow('Animals').click()

        // Any (the default): pages with either tag.
        await sidebar.showTagFilterMode()
        await expect(sidebar.tagFilterModeButton).toHaveText('Any')
        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeVisible()
        await expect(library.card(c!.title!)).toBeHidden()

        await sidebar.switchTagFilterMode()
        // Not all: pages without both tags.
        await expect(sidebar.tagFilterModeButton).toHaveText('Not all')
        await expect(library.card(a!.title!)).toBeVisible()
        await expect(library.card(c!.title!)).toBeVisible()
        await expect(library.card(b!.title!)).toBeHidden()

        await sidebar.switchTagFilterMode()
        // Not any: pages with neither tag.
        await expect(sidebar.tagFilterModeButton).toHaveText('Not Any')
        await expect(library.card(c!.title!)).toBeVisible()
        await expect(library.card(a!.title!)).toBeHidden()
        await expect(library.card(b!.title!)).toBeHidden()

        await sidebar.switchTagFilterMode()
        // All: pages with both tags.
        await expect(sidebar.tagFilterModeButton).toHaveText('All')
        await expect(library.card(b!.title!)).toBeVisible()
        await expect(library.card(a!.title!)).toBeHidden()
        await expect(library.card(c!.title!)).toBeHidden()
    })
})

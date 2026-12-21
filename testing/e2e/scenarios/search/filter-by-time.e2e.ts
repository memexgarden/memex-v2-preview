import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { FilterSidebarPageObject } from '../../page-objects/filter-sidebar-page-object.ts'
import { LibraryPageObject } from '../../page-objects/library-page-object.ts'

// Real public pages, saved during the test, so "saved now" is the only date
// the test relies on (no hard-coded calendar dates).
const PAGES = [
    'https://en.wikipedia.org/wiki/Photosynthesis',
    'https://en.wikipedia.org/wiki/Tardigrade',
]

describe('filter by time', () => {
    test('a recent preset keeps pages saved just now, and All time restores the range', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const {
            account,
            pages: [photosynthesis, tardigrade],
        } = await accounts.copy('library', { urls: PAGES })
        await signIn(app, browser, account)
        const library = new LibraryPageObject(app, screen)
        const sidebar = new FilterSidebarPageObject(app, screen)
        await library.goto()
        await expect(library.card(tardigrade!.title!)).toBeVisible()
        await sidebar.expandFilter('Time Range')

        await sidebar.chooseTimeRange('Last 48 hours')

        await expect(sidebar.timeRangeButton).toHaveAccessibleName(
            'Last 48 hours',
        )
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeVisible()

        await sidebar.chooseTimeRange('Today')

        await expect(sidebar.timeRangeButton).toHaveAccessibleName('Today')
        await expect(library.card(photosynthesis!.title!)).toBeVisible()
        await expect(library.card(tardigrade!.title!)).toBeVisible()

        await sidebar.chooseTimeRange('All time')

        await expect(sidebar.timeRangeButton).toHaveAccessibleName('All time')
        await expect(library.card(tardigrade!.title!)).toBeVisible()
    })
})

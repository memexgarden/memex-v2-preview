import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { BottomSheetPageObject } from '../../page-objects/bottom-sheet-page-object.ts'
import { PhoneDashboardPageObject } from '../../page-objects/phone-dashboard-page-object.ts'

// Real public pages; titles and URLs come from the live save. "tardigrade"
// occurs only in the Tardigrade article's title (see search/keyword-search).
const PHOTOSYNTHESIS = 'https://en.wikipedia.org/wiki/Photosynthesis'
const TARDIGRADE = 'https://en.wikipedia.org/wiki/Tardigrade'

describe('the dashboard on a phone', () => {
    test('shows the library with the bottom bar, and a search narrows it to the matching item', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const photosynthesis = seeded.page(PHOTOSYNTHESIS)
        const tardigrade = seeded.page(TARDIGRADE)
        await signIn(app, browser, seeded.account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        await dashboard.goto()
        await expect(dashboard.card(photosynthesis!.title!)).toBeVisible()
        await expect(dashboard.card(tardigrade!.title!)).toBeVisible()
        await expect(dashboard.settingsButton).toBeVisible()
        await expect(dashboard.sortButton).toBeVisible()
        await expect(dashboard.filtersButton).toBeVisible()

        await dashboard.searchUntilShown('tardigrade', tardigrade!.title!)

        await expect(dashboard.card(tardigrade!.title!)).toBeVisible()
        await expect(dashboard.card(photosynthesis!.title!)).toBeHidden()

        await dashboard.clearSearch()

        await expect(dashboard.card(photosynthesis!.title!)).toBeVisible()
        await expect(dashboard.card(tardigrade!.title!)).toBeVisible()
        // The phone layout survives a reload.
        await browser.reload()
        await expect(dashboard.card(tardigrade!.title!)).toBeVisible()
        await dashboard.tapCard(tardigrade!.title!)
        await expect(
            new BottomSheetPageObject(screen).cardActionsSheet,
        ).toBeVisible()
    })

    test('Annotate opens the saved page in a new tab and leaves the dashboard as it was', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const seeded = await accounts.seeded('library')
        const page = seeded.page(TARDIGRADE)
        await signIn(app, browser, seeded.account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        const sheets = new BottomSheetPageObject(screen)
        await dashboard.goto()
        await dashboard.tapCard(page.title!)

        const pageTab = await browser.waitForPopup(() =>
            sheets.chooseCardAction('Annotate'),
        )

        expect(await pageTab.url()).toBe(page.url)
        await pageTab.close()
        await expect(dashboard.card(page.title!)).toBeVisible()
        await expect(sheets.cardActionsSheet).toBeHidden()
        await expect(browser).toHaveURL(/\/dashboard\?mobilePreview=1$/)
    })
})
